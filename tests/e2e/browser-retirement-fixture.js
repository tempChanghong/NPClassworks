import {api, origin} from "./environment.js";

const prefix = "classworks-v2-screen-";
export const queue = prefix + "publication-queue:room";
const draft = prefix + "homework-draft:room:new:tab:old";

export function useRetiredScreen(test) {
  test.use({serviceWorkers: "block", viewport: {width: 320, height: 740},
    storageState: {cookies: [], origins: [{origin, localStorage: Object.entries({
      "classworks-v2-oobe": JSON.stringify({version: 1, completed: true, roleHint: "screen"}),
      "npclassworks-device-id": "device-old",
      [prefix + "token"]: "old",
      [prefix + "session-cache"]: "old",
      [prefix + "feed-cache:room"]: "old",
      [queue]: JSON.stringify([{input: {content: "第一题", token: "private"}}]),
      [draft]: JSON.stringify({content: "第二题"}),
      [draft + "-broken"]: "{",
      [prefix + "publication-queue:room2"]: JSON.stringify([{input: {content: "其他班"}}]),
    }).map(([name, value]) => ({name, value}))}]},
  });

  test.beforeEach(async ({request}) => {
    await request.post(origin + "/__test/release", {data: {release: "previous"}});
    await request.post(api + "/__test/reset");
  });
}
