//go:build wasip1

// Added to TypeScript 7.1's cmd/tsc. The compiler, LSP implementation and
// content mapper host stay unchanged. Only their transports live here.
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"sync"

	"github.com/microsoft/TypeScript/tsc/internal/bundled"
	"github.com/microsoft/TypeScript/tsc/internal/json"
	"github.com/microsoft/TypeScript/tsc/internal/jsonrpc"
	"github.com/microsoft/TypeScript/tsc/internal/lsp"
	"github.com/microsoft/TypeScript/tsc/internal/lsp/lsproto"
	"github.com/microsoft/TypeScript/tsc/internal/tspath"
)

type event struct {
	Closed  bool       `json:"closed,omitempty"`
	Channel int        `json:"channel"`
	Package string     `json:"package,omitempty"`
	Message json.Value `json:"message,omitempty"`
	Error   string     `json:"error,omitempty"`
}

type bridge struct {
	mu    sync.Mutex
	in    []*lsproto.Message
	wake  chan struct{}
	out   []event
	next  int
	pipes map[int]*jsonrpc.Writer
}

var host *bridge

func (b *bridge) Read() (*lsproto.Message, error) {
	for {
		b.mu.Lock()
		if len(b.in) > 0 {
			msg := b.in[0]
			b.in[0] = nil
			b.in = b.in[1:]
			b.mu.Unlock()
			return msg, nil
		}
		b.mu.Unlock()
		<-b.wake
	}
}

func (b *bridge) queue(e event) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.out = append(b.out, e)
}

func (b *bridge) Write(msg *lsproto.Message) error {
	data, err := json.Marshal(msg)
	if err == nil {
		b.queue(event{Message: data})
	}
	return err
}

type endpoint struct {
	*io.PipeReader
	*io.PipeWriter
}

func (e endpoint) Close() error {
	e.PipeWriter.Close()
	return e.PipeReader.Close()
}

// The synthetic npm manifests declare ["browser", packageName]. Never run
// a command from a project. Each mapper connection has its own JSON-RPC IDs.
func (b *bridge) spawn(command []string, dir string, stderr io.Writer) (io.ReadWriteCloser, error) {
	if len(command) != 2 || command[0] != "browser" {
		return nil, fmt.Errorf("only registered browser content mappers are supported")
	}
	requests, stdin := io.Pipe()
	stdout, responses := io.Pipe()
	b.mu.Lock()
	b.next++
	id := b.next
	b.pipes[id] = jsonrpc.NewWriter(responses)
	b.mu.Unlock()
	go func() {
		defer requests.Close()
		defer responses.Close()
		reader := jsonrpc.NewReader(requests)
		for {
			data, err := reader.Read()
			if err != nil {
				break
			}
			b.queue(event{Channel: id, Package: command[1], Message: data})
		}
		b.mu.Lock()
		delete(b.pipes, id)
		b.mu.Unlock()
		b.queue(event{Channel: id})
	}()
	return endpoint{stdout, stdin}, nil
}

//go:wasmexport browser_start
func browserStart(n uint32) uint32 {
	return guarded("starting LSP", n, 0, func() uint32 {
		if host != nil {
			return fail("LSP already started")
		}
		host = &bridge{wake: make(chan struct{}, 1), pipes: make(map[int]*jsonrpc.Writer)}
		server := lsp.NewServer(&lsp.ServerOptions{
			In: host, Out: host, Err: os.Stderr,
			Cwd: tspath.RootedDirectoryPathFromAbsolute(string(requestBuffer[:n])),
			FS:  bundled.WrapFS(reactor.BrowserFS()), DefaultLibraryPath: bundled.LibPath(),
			Spawn: host.spawn, NpmInstall: getNpmInstall(),
		})
		go func() {
			if err := server.Run(context.Background()); err != nil && !errors.Is(err, context.Canceled) {
				host.queue(event{Error: err.Error()})
			} else {
				host.queue(event{Closed: true})
			}
		}()
		return statusOK
	})
}

//go:wasmexport browser_send
func browserSend(n uint32, channel int32) uint32 {
	return guarded("sending RPC", n, 0, func() uint32 {
		data := append([]byte(nil), requestBuffer[:n]...)
		if channel != 0 {
			host.mu.Lock()
			pipe := host.pipes[int(channel)]
			host.mu.Unlock()
			// The server may already have cancelled this connection.
			if pipe != nil {
				_ = pipe.Write(data)
			}
			return statusOK
		}
		msg := new(lsproto.Message)
		if err := msg.UnmarshalJSON(data); err != nil {
			return fail(err.Error())
		}
		host.mu.Lock()
		host.in = append(host.in, msg)
		host.mu.Unlock()
		select {
		case host.wake <- struct{}{}:
		default:
		}
		return statusOK
	})
}

//go:wasmexport browser_poll
func browserPoll() uint32 {
	return guarded("polling LSP", 0, 0, func() uint32 {
		// Yield to Go goroutines, including timers, without blocking the worker
		// while the server is waiting for the client or an async transform.
		runRunnable()
		host.mu.Lock()
		events := host.out
		host.out = nil
		host.mu.Unlock()
		if len(events) == 0 {
			setResponse(nil)
			return statusOK
		}
		data, err := json.Marshal(events)
		if err != nil {
			return fail(err.Error())
		}
		setResponse(data)
		return statusOK
	})
}
