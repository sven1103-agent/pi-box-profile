/**
 * The dev-server ports a profile grants, and the loopback band that makes them reachable.
 *
 * A program in a box cannot listen on a network port, even on 127.0.0.1. The one exception is the
 * AGENT's own server, on a port a profile names with `[[agent.ingress]]`: `listen` is the port Box
 * binds on the host, outside the sandbox, and `workload_port` the port the agent binds inside it.
 *
 * Two properties are silent when they break, which is why they are checked here:
 *
 *   - A `workload_port` OUTSIDE the loopback band `policy.dw` permits binds successfully and is
 *     unreachable from the agent's own browser - the shape that reads as "the server is up and the
 *     page will not load".
 *   - On macOS a `listen` port equal to any `workload_port` is refused by Box Core at launch.
 *
 * Falsification: change one `workload_port` to 9000 and watch this fail; set a `listen` port equal
 * to a `workload_port` and watch the second check fail.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Every `[[agent.ingress]]` row as { listen, workload } — a row missing either is reported, not skipped. */
function ingressRows(text) {
  const rows = [];
  let listen;
  let workload;
  const flush = () => {
    if (listen !== undefined || workload !== undefined) rows.push({ listen, workload });
    listen = undefined;
    workload = undefined;
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[")) {
      flush();
      continue;
    }
    const listenMatch = /^listen\s*=\s*"([^"]+)"/.exec(line);
    if (listenMatch !== null) {
      listen = listenMatch[1];
      continue;
    }
    const workloadMatch = /^workload_port\s*=\s*(\d+)/.exec(line);
    if (workloadMatch !== null) workload = Number(workloadMatch[1]);
  }
  flush();
  return rows;
}

/** The port band the policy's loopback permits cover, read from the rules themselves. */
function loopbackBand(policy) {
  const bands = [...policy.matchAll(/context\.input\.port\s*>=\s*(\d+)\s*&&\s*context\.input\.port\s*<=\s*(\d+)/g)].map(
    (match) => ({ from: Number(match[1]), to: Number(match[2]) }),
  );
  if (bands.length === 0) throw new Error("policy.dw carries no loopback port band");
  return bands;
}

export const checks = [
  {
    id: "dev-server-workload-ports-lie-in-the-policy-band",
    title: "Every [[agent.ingress]] workload port sits inside the loopback band policy.dw permits",
    why:
      "A port outside the band binds and is unreachable: the agent's own browser and HTTP client are " +
      "refused at net:connect or http:request, and the failure names nothing about the port.",
    kind: "static",
    run({ root }) {
      const profile = readFileSync(join(root, "profile", "profile.toml"), "utf8");
      const policy = readFileSync(join(root, "profile", "policy.dw"), "utf8");
      const rows = ingressRows(profile);
      if (rows.length === 0) throw new Error("profile.toml declares no [[agent.ingress]] row");
      if (rows.length > 5) throw new Error(rows.length + " [[agent.ingress]] rows; Box accepts at most five");
      const bands = loopbackBand(policy);
      for (const row of rows) {
        if (row.workload === undefined) throw new Error("an [[agent.ingress]] row has no workload_port: " + JSON.stringify(row));
        if (!bands.some((band) => row.workload >= band.from && row.workload <= band.to)) {
          throw new Error(
            "workload_port " + row.workload + " lies outside the loopback band " + bands.map((b) => b.from + "-" + b.to).join(", ") +
              " that policy.dw permits, so the agent's own browser cannot reach it",
          );
        }
      }
      return rows.length + " ingress rows inside " + bands.map((b) => b.from + "-" + b.to).join(", ");
    },
  },
  {
    id: "dev-server-relay-port-is-not-a-workload-port",
    title: "No [[agent.ingress]] listen port equals any workload_port",
    why:
      "Box Core on macOS refuses a profile where a relay port and a workload port are the same number, " +
      "so the whole session fails to launch rather than the one server.",
    kind: "static",
    run({ root }) {
      const profile = readFileSync(join(root, "profile", "profile.toml"), "utf8");
      const rows = ingressRows(profile);
      const workloads = new Set(rows.map((row) => row.workload));
      const listens = new Set(rows.map((row) => row.listen));
      if (listens.size !== rows.length) throw new Error("two [[agent.ingress]] rows share a listen port: " + JSON.stringify(rows));
      if (workloads.size !== rows.length) throw new Error("two [[agent.ingress]] rows share a workload_port: " + JSON.stringify(rows));
      for (const row of rows) {
        const port = Number(String(row.listen ?? "").split(":").pop());
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("listen is not host:port: " + JSON.stringify(row.listen));
        if (workloads.has(port)) {
          throw new Error("listen port " + port + " is also a workload_port; on macOS Box refuses that");
        }
      }
      return rows.map((row) => row.listen + " -> " + row.workload).join(", ");
    },
  },
];
