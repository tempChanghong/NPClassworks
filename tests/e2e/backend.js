import {createServer} from "node:http";
import {Server} from "socket.io";
import {apiPort, origin} from "./environment.js";

export function startTestBackend(port = apiPort, {site = origin, createHttpServer = createServer} = {}) {
  const school = {id: "school", code: "E2E", name: "浏览器测试学校", teacherAuthMode: "PERSONAL_PIN"};
  const term = {id: "term", schoolId: school.id, school, status: "ACTIVE"};
  const subject = {id: "math", name: "数学", code: "MATH"};
  const workspace = {id: "class-a", code: "C1", name: "高一一班", type: "ADMIN_CLASS", termId: term.id, term,
    gradeId: "grade", subjectRules: [{subjectId: subject.id, deliveryMode: "ADMIN_CLASS"}]};
  const account = {id: "teacher", name: "测试教师"};
  let items = [];
  let versionChecks = [];
  let roomJoins = 0;
  let socketEvents = 0;
  let uploadsAvailable = true;
  let uploadRequests = [];
  let screenFeedRequests = 0;
  let historyRows = [];
  let historyRequests = [];
  let commands = [];
  let commandAcknowledgements = [];
  let serveSchoolsHtml = false;
  let fakeNow = null;
  const nowIso = () => new Date(fakeNow ?? Date.now()).toISOString();
  const server = createHttpServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", site);
    res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization,X-Classworks-Screen-Token,If-Match");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,PUT,OPTIONS");
    if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
    const path = new URL(req.url, "http://localhost").pathname;
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    const reply = (data, status = 200) => {
      res.writeHead(status, {"Content-Type": "application/json", "Cache-Control": "no-store"});
      res.end(JSON.stringify(status >= 400 ? data : {data}));
    };
    if (path === "/__test/reset") {
      // A closed browser's polling transport can remain until the heartbeat
      // timeout. Isolate test cases; never reset connections within a stress cycle.
      io.disconnectSockets(true);
      items = []; versionChecks = []; roomJoins = 0; socketEvents = 0;
      uploadsAvailable = true; uploadRequests = [];
      screenFeedRequests = 0;
      historyRows = []; historyRequests = [];
      commands = []; commandAcknowledgements = []; serveSchoolsHtml = false; fakeNow = null;
      return reply({});
    }
    if (path === "/__test/clock" && req.method === "POST") {
      fakeNow = body.time ? Date.parse(body.time) : null;
      return reply({now: nowIso()});
    }
    if (path === "/__test/state") return reply({items, versionChecks, roomJoins, socketEvents, uploadRequests, historyRequests,
      screenFeedRequests, commandAcknowledgements, connections: io.of("/").sockets.size,
      classroomSubscribers: io.of("/").adapter.rooms.get(workspace.id)?.size || 0});
    if (path === "/__test/history") {
      const item = items[0];
      item.revision = 45;
      historyRows = Array.from({length:45}, (_, i) => ({id: `history-${45-i}`, revision: 45-i,
        createdAt: new Date().toISOString(), actorType: "ACCOUNT", editor: account, isCertified: true,
        snapshot: {...item, content: `历史正文${45-i}`}}));
      return reply({});
    }
    if (path === "/__test/drop-connections" && req.method === "POST") {
      // Close the transport, allowing the real Socket.IO client's automatic retry.
      for (const socket of io.of("/").sockets.values()) socket.conn.close();
      return reply({});
    }
    if (path === "/__test/roster-updated" && req.method === "POST") {
      io.to(workspace.id).emit("classroom.roster.updated", {content: {administrativeClassId: workspace.id}});
      return reply({ok: true});
    }
    if (path === "/__test/invalidation-burst" && req.method === "POST") {
      for (let i = 0; i < 20; i++) io.to(workspace.id).emit("publication.updated", {content: {}});
      return reply({});
    }
    if (path === "/__test/upload-availability" && req.method === "POST") {
      uploadsAvailable = body.available === true;
      return reply({uploadsAvailable});
    }
    if (path === "/__test/concurrent-edit") {
      const item = items.find((candidate) => candidate.id === body.id);
      Object.assign(item, {content: body.content, revision: item.revision + 1, updatedAt: new Date().toISOString()});
      return reply(item);
    }
    if (path.startsWith("/api/v2/classroom-screens/") && req.headers["x-classworks-screen-token"] !== "screen-token") {
      return reply({message: "screen unauthorized"}, 401);
    }
    if (path === "/api/v2/setup/status") {
      res.writeHead(200, {"Content-Type": "application/json", "Cache-Control": "no-store"});
      return res.end(JSON.stringify({success: true, data: {state: "COMPLETED"}}));
    }
    if (path === "/accounts/oauth/providers") return reply([]);
    if (path === "/accounts/profile") return reply(account);
    if (path === "/accounts/logout") return reply({});
    if (path === "/accounts/preferences/teacher-targets") return reply({preferences: body.preferences || {favorites: [], recent: []}});
    if (path === "/__test/schools-response" && req.method === "POST") {
      serveSchoolsHtml = body.html === true;
      return reply({});
    }
    if (path === "/api/v2/catalog/schools") {
      res.writeHead(200, {"Content-Type": serveSchoolsHtml ? "text/html" : "application/json", "Cache-Control": "no-store"});
      return res.end(serveSchoolsHtml ? "<!doctype html><title>SPA fallback</title>" : JSON.stringify({success: true, data: [school]}));
    }
    if (path === "/api/v2/catalog/terms/current") return reply(term);
    if (path === "/api/v2/catalog/grades") return reply([{id: "grade", name: "高一"}]);
    if (path === "/api/v2/catalog/workspaces") return reply([workspace]);
    if (path === "/api/v2/catalog/subjects") return reply([subject]);
    if (path === "/api/v2/catalog/administrative-classes/class-a/course-options") return reply({
      administrativeClass: {id: workspace.id, name: workspace.name},
      subjects: [{subject, deliveryMode: "ADMIN_CLASS", courseGroups: [], requiresSelection: false}],
    });
    if (path === "/api/v2/catalog/administrative-classes/class-a/student-selection/validate") {
      return reply({normalized: {courseGroupIds: {}, declinedSubjectIds: []}, issues: [], confirmedAt: new Date().toISOString()});
    }
    if (path.endsWith("/homework-settings")) return reply({});
    if (path === "/api/v2/me/workspaces") return reply([{role: "TEACHER", workspace}]);
    if (path === "/api/v2/me/schools") return reply([{role: "TEACHER", school}]);
    if (path === "/api/v2/classroom-screens/session") return reply({
      binding: {id: "screen-a", schoolId: school.id, name: "测试大屏", administrativeClassId: workspace.id, administrativeClass: workspace}, workspaces: [workspace], homeworkSettings: {},
    });
    if (path === "/__test/reload-command") {
      commands = [{id: "reload-test", type: "RELOAD_APP", createdAt: new Date().toISOString()}];
      return reply({});
    }
    if (path === "/api/v2/classroom-screens/heartbeat") return reply({receivedAt: new Date().toISOString(), commands});
    if (path === "/api/v2/classroom-screens/commands/reload-test/ack") {
      commandAcknowledgements.push(body); commands = []; return reply({});
    }
    if (path.endsWith("/notification-deliveries")) return reply([]);
    if (path === "/api/v2/publications/action-required") return reply({items: [], total: 0, summary: {}});
    if (/^\/api\/v2\/(?:classroom-screens\/)?publications\/[^/]+\/revisions$/.test(path)) {
      const query = new URL(req.url, "http://localhost").searchParams;
      const limit = Number(query.get("limit") || 20);
      const before = Number(query.get("beforeRevision") || Infinity);
      historyRequests.push({limit, before: Number.isFinite(before) ? before : null});
      const rows = historyRows.filter(item => item.revision < before);
      const page = rows.slice(0, limit);
      return reply({items: page, nextBeforeRevision: rows.length > limit ? page.at(-1).revision : null});
    }
    if (/^\/api\/v2\/publications\/[^/]+\/restore$/.test(path)) {
      const item = items[0];
      if (req.headers["if-match"] !== `"${item.revision}"`) return reply({code: "PUBLICATION_REVISION_CONFLICT", message: "版本冲突"}, 409);
      item.content = historyRows.find(row => row.revision === body.sourceRevision).snapshot.content;
      item.revision++;
      historyRows.unshift({...historyRows[0], id: `history-${item.revision}`, revision: item.revision,
        snapshot: {...item}, action: "RESTORED", restoredFromRevision: body.sourceRevision});
      return reply(item);
    }
    if (/^\/api\/v2\/publications\/[^/]+\/screen-deliveries$/.test(path)) return reply({screens: []});
    if (path.endsWith("/feed")) {
      if (path === "/api/v2/classroom-screens/feed") screenFeedRequests++;
      const query = new URL(req.url, "http://localhost").searchParams;
      if (query.has("weekStart")) {
        const weekStart = query.get("weekStart"), weekView = query.get("weekView");
        const start = new Date(`${weekStart}T00:00:00${weekView === "due" ? "+08:00" : "Z"}`).getTime();
        const selected = items.filter(item => {
          const date = new Date(weekView === "due" ? item.dueAt : item.boardDate).getTime();
          return item.type === "ASSIGNMENT" && item.status === "PUBLISHED" && new Date(item.publishAt).getTime() <= Date.now()
            && date >= start && date < start + 7 * 86400000;
        });
        const skip = Number(query.get("skip") || 0), limit = Number(query.get("limit") || 100);
        return reply({items: selected.slice(skip, skip + limit), total: selected.length, weekStart, weekView});
      }
      return reply({items, generatedAt: nowIso()});
    }
    if (["/api/v2/publications", "/api/v2/classroom-screens/publications"].includes(path)) {
      if (req.method === "GET") return reply({items});
      uploadRequests.push({clientRequestId: body.clientRequestId, available: uploadsAvailable});
      if (!uploadsAvailable) return reply({message: "Upload service temporarily unavailable"}, 503);
      const existing = body.clientRequestId && items.find((item) => item.clientRequestId === body.clientRequestId);
      if (existing) return reply(existing);
      const now = nowIso();
      const publication = {...body, id: `pub-${items.length + 1}`, type: body.type || "ASSIGNMENT", status: body.status || "PUBLISHED", revision: 1,
        isCertified: path === "/api/v2/publications", author: account, subject, priority: body.priority || "NORMAL",
        publishAt: body.publishAt || now, updatedAt: now, createdAt: now,
        targets: [{workspaceId: workspace.id, workspace}]};
      items.push(publication);
      socketEvents++;
      io.to(workspace.id).emit("publication.created", {content: {publicationId: publication.id}});
      return reply(publication, 201);
    }
    const match = path.match(/^\/api\/v2\/(?:classroom-screens\/)?publications\/([^/]+)$/);
    if (match) {
      const item = items.find((candidate) => candidate.id === match[1]);
      if (!item) return reply({message: "not found"}, 404);
      if (req.method === "GET") return reply(item);
      versionChecks.push(req.headers["if-match"]);
      if (req.headers["if-match"] !== `"${item.revision}"`) return reply({
        code: "PUBLICATION_REVISION_CONFLICT", message: "版本冲突", details: {revision: item.revision, isCertified: item.isCertified},
      }, 409);
      Object.assign(item, body, {revision: item.revision + 1, updatedAt: new Date().toISOString()});
      socketEvents++;
      io.to(workspace.id).emit("publication.updated", {content: {publicationId: item.id}});
      return reply(item);
    }
    return reply({message: `Unimplemented fixture: ${req.method} ${path}`}, 404);
  });
  const io = new Server(server, {cors: {origin: site}});
  io.on("connection", (socket) => {
    socket.on("join-workspaces", ({workspaceIds}) => { socket.join(workspaceIds); roomJoins++; });
    socket.on("leave-workspaces", ({workspaceIds} = {}) => {
      for (const room of workspaceIds || [...socket.rooms]) if (room !== socket.id) socket.leave(room);
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve({server, io});
    });
  });
}
