package wasmreactor

import "github.com/microsoft/TypeScript/tsc/internal/vfs"

// BrowserFS shares the API reactor's in-memory project with the LSP server.
func (r *Reactor) BrowserFS() vfs.FS { return r.files }
