import { defineChannel, POST } from "eve/channels";
import { runPreviewIssueSmoke } from "../../lib/preview-issue-smoke.js";

export default defineChannel({
  routes: [
    POST("/eve/v1/forge/preview-issue-smoke", (request) => runPreviewIssueSmoke(request)),
  ],
});
