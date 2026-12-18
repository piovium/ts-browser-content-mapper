// @ts-check
import { vueContentMapper as mapper } from "@vue/content-mapper/lib/mapper/vueContentMapper.js";

export default {
  initialize: () => ({
    positionEncoding: "utf-16",
    diagnosticSource: mapper.diagnosticSource,
  }),
  openProject: mapper.openProject,
  /** @param {{projectHandle: string}} params */
  closeProject: ({ projectHandle }) => mapper.closeProject(projectHandle),
  transform: mapper.transform,
};
