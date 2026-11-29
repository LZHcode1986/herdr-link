import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { herdrLinkV2Plugin } from "../src/opencode-v2.ts";
import { setHerdrRunnerForTests } from "../src/herdr.ts";
import { COMMUNICATION_CONTRACT } from "../src/protocol.ts";

const envKeys = ["HERDR_ENV", "HERDR_BIN_PATH", "HERDR_PANE_ID"] as const;
const original = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const SESSION_DIRECTORY = "/tmp/herdr-session-project";

type Tool = {
  name: string;
  description: string;
  input: { properties: Record<string, unknown>; additionalProperties: boolean };
  options?: { codemode?: boolean };
  execute(input: unknown, ctx: { sessionID: string }): Promise<{ content?: string }>;
};
type ContextEvent = { sessionID: string; system: Array<{ type: string; text: string }> };
type AgentSession = { agent: string; kind: string; source: string; value: string };
type Pane = {
  pane_id: string;
  name?: string;
  workspace_id?: string;
  cwd?: string;
  foreground_cwd?: string;
  agent_session?: AgentSession;
};
type Session = { id: string; parentID?: string; location: { directory: string } };

function harness(
  options: {
    sessions?: Record<string, Session>;
    sessionError?: boolean;
    panes?: Pane[];
    pluginDirectory?: string;
  } = {},
) {
  const tools: Tool[] = [];
  const hooks: Record<string, (event: ContextEvent) => Promise<void> | void> = {};
  const sessions: Record<string, Session> = options.sessions ?? {
    "session-a": { id: "session-a", location: { directory: SESSION_DIRECTORY } },
  };
  const ctx = {
    location: { directory: options.pluginDirectory ?? "/tmp/herdr-plugin-location" },
    tool: {
      async transform(callback: (editor: { add: (value: Tool) => void }) => void) {
        callback({ add: (tool) => tools.push(tool) });
      },
    },
    session: {
      async get(input: { sessionID: string }) {
        if (options.sessionError) throw new Error("session lookup failed");
        const session = sessions[input.sessionID];
        if (!session) throw new Error("unknown session");
        return session;
      },
      async hook(name: string, callback: (event: ContextEvent) => Promise<void> | void) {
        hooks[name] = callback;
      },
    },
  };
  const panes: Pane[] =
    options.panes ??
    [
      {
        pane_id: "self",
        name: "self",
        workspace_id: "ws-1",
        cwd: SESSION_DIRECTORY,
        agent_session: { agent: "opencode", kind: "id", source: "herdr:opencode", value: "session-a" },
      },
    ];
  return { ctx, tools, hooks, panes, sessions };
}

const closedPanes: string[] = [];
const prompted: Array<{ to: string; text: string }> = [];

function cliError(code: string, message: string): Error {
  return Object.assign(new Error(message), {
    stdout: JSON.stringify({ error: { code, message } }),
    stderr: "",
  });
}

function paneRecord(pane: Pane): Record<string, unknown> {
  return {
    name: pane.name,
    workspace_id: pane.workspace_id ?? "ws-1",
    pane_id: pane.pane_id,
    agent_status: "working",
    agent_session:
      pane.agent_session === undefined
        ? null
        : {
            agent: pane.agent_session.agent,
            kind: pane.agent_session.kind,
            source: pane.agent_session.source,
            value: pane.agent_session.value,
          },
    cwd: pane.cwd,
    foreground_cwd: pane.foreground_cwd,
  };
}

function findPane(panes: Pane[], target: string): Pane | undefined {
  return panes.find((pane) => pane.pane_id === target) ?? panes.find((pane) => pane.name === target);
}

function installRunner(panes: Pane[], mode: "ok" | "unavailable" = "ok") {
  setHerdrRunnerForTests(async (_file, args) => {
    if (mode === "unavailable") throw new Error("spawn herdr ENOENT");
    if (args[0] === "agent" && args[1] === "list") {
      return { stdout: JSON.stringify({ result: { agents: panes.map(paneRecord) } }), stderr: "" };
    }
    if (args[0] === "agent" && args[1] === "get") {
      const pane = findPane(panes, String(args[2]));
      if (!pane) throw cliError("agent_not_found", "not found");
      return { stdout: JSON.stringify({ result: paneRecord(pane) }), stderr: "" };
    }
    if (args[0] === "agent" && args[1] === "prompt") {
      prompted.push({ to: String(args[2]), text: String(args[3]) });
      return { stdout: JSON.stringify({ result: { agent_prompted: args[2] } }), stderr: "" };
    }
    if (args[0] === "tab" && args[1] === "create") {
      return {
        stdout: JSON.stringify({ result: { tab: { tab_id: "tab-1" }, root_pane: { pane_id: "pane-new" } } }),
        stderr: "",
      };
    }
    if (args[0] === "pane" && args[1] === "list") {
      return {
        stdout: JSON.stringify({ result: { panes: [{ tab_id: "tab-1", pane_id: "pane-new" }] } }),
        stderr: "",
      };
    }
    if (args[0] === "agent" && args[1] === "start") {
      return {
        stdout: JSON.stringify({
          result: {
            type: "agent_started",
            agent: { name: String(args[2]), cwd: "/worktrees/slice-a", foreground_cwd: "/worktrees/slice-a" },
          },
        }),
        stderr: "",
      };
    }
    if (args[0] === "pane" && args[1] === "close") {
      closedPanes.push(String(args[2]));
      return { stdout: JSON.stringify({ result: { closed: true } }), stderr: "" };
    }
    throw new Error("unexpected mocked Herdr command " + args.join(" "));
  });
}

function cleanup() {
  setHerdrRunnerForTests(undefined);
  closedPanes.length = 0;
  prompted.length = 0;
  for (const key of envKeys) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
}

async function setup(fixture: ReturnType<typeof harness>) {
  await herdrLinkV2Plugin.setup(fixture.ctx as never);
  const gateway = fixture.tools[0];
  assert.ok(gateway, "gateway must be registered");
  return gateway;
}

test("OpenCode 2 registers one gateway outside any Herdr environment", async (t) => {
  t.after(cleanup);
  for (const key of envKeys) delete process.env[key];
  installRunner([]);
  const fixture = harness();
  const gateway = await setup(fixture);
  assert.equal(herdrLinkV2Plugin.id, "herdr-link");
  assert.equal(fixture.tools.length, 1);
  assert.equal(gateway.name, "herdr_link");
  // Directly listed for the model: plugin tools default to the Code Mode
  // catalog only, which the model cannot reach before it knows the name.
  assert.deepEqual(gateway.options, { codemode: false });
  assert.match(gateway.description, /only when the user explicitly asks/);
  assert.deepEqual(Object.keys(gateway.input.properties), ["action", "to", "message", "agent", "name", "with", "cwd", "config_agent", "kind", "args"]);
  assert.equal(gateway.input.additionalProperties, false);
  assert.equal(typeof fixture.hooks.context, "function");
});

test("OpenCode 2 activates per session and injects the contract only when activated", async (t) => {
  t.after(cleanup);
  installRunner(harness().panes);
  const fixture = harness();
  const gateway = await setup(fixture);

  const dormant: ContextEvent = { sessionID: "session-b", system: [{ type: "text", text: "base" }] };
  await fixture.hooks.context!(dormant);
  assert.equal(dormant.system.length, 1);

  const first = await gateway.execute({}, { sessionID: "session-a" });
  assert.deepEqual(JSON.parse(first.content ?? ""), { status: "active", capabilities: ["start", "peers", "send", "close"] });
  const active: ContextEvent = { sessionID: "session-a", system: [{ type: "text", text: "base" }] };
  await fixture.hooks.context!(active);
  await fixture.hooks.context!(active);
  assert.equal(active.system.length, 2);
  assert.ok(active.system[1]!.text.startsWith(COMMUNICATION_CONTRACT));
  assert.match(active.system[1]!.text, /single herdr_link gateway/);
  await fixture.hooks.context!(dormant);
  assert.equal(dormant.system.length, 1);
});

test("OpenCode 2 attributes the session to its pane by reported Agent Session id", async (t) => {
  t.after(cleanup);
  const fixture = harness();
  installRunner(fixture.panes);
  const gateway = await setup(fixture);
  const peers = await gateway.execute({ action: "peers" }, { sessionID: "session-a" });
  const data = JSON.parse(peers.content ?? "{}");
  assert.equal(data.self.name, "self");
  assert.deepEqual(data.peers, []);
});

test("OpenCode 2 attributes a child session through its root session", async (t) => {
  t.after(cleanup);
  const fixture = harness({
    sessions: {
      child: { id: "child", parentID: "session-a", location: { directory: SESSION_DIRECTORY } },
      "session-a": { id: "session-a", location: { directory: SESSION_DIRECTORY } },
    },
  });
  installRunner(fixture.panes);
  const gateway = await setup(fixture);
  const peers = await gateway.execute({ action: "peers" }, { sessionID: "child" });
  const data = JSON.parse(peers.content ?? "{}");
  assert.equal(data.self.name, "self");
});

test("OpenCode 2 falls back to the unique session directory when no Agent Session id is reported", async (t) => {
  t.after(cleanup);
  const fixture = harness({
    panes: [{ pane_id: "self", name: "self", workspace_id: "ws-1", cwd: SESSION_DIRECTORY }],
  });
  installRunner(fixture.panes);
  const gateway = await setup(fixture);
  const peers = await gateway.execute({ action: "peers" }, { sessionID: "session-a" });
  const data = JSON.parse(peers.content ?? "{}");
  assert.equal(data.self.name, "self");
});

test("OpenCode 2 fails closed when the session cannot be attributed to a unique pane", async (t) => {
  t.after(cleanup);

  // No live pane matches the session: neither by Agent Session id nor directory.
  const unmatched = harness({
    panes: [{ pane_id: "other", name: "other", cwd: "/tmp/herdr-other-project" }],
  });
  installRunner(unmatched.panes);
  const unmatchedGateway = await setup(unmatched);
  await assert.rejects(() => unmatchedGateway.execute({ action: "peers" }, { sessionID: "session-a" }), /SELF_UNNAMED/);
  await assert.rejects(() => unmatchedGateway.execute({}, { sessionID: "session-a" }), /SELF_UNNAMED/);

  // Two panes share the project directory and none reports the session id.
  cleanup();
  const ambiguous = harness({
    panes: [
      { pane_id: "self", name: "self", cwd: SESSION_DIRECTORY },
      { pane_id: "other", name: "other", cwd: SESSION_DIRECTORY },
    ],
  });
  installRunner(ambiguous.panes);
  const ambiguousGateway = await setup(ambiguous);
  await assert.rejects(() => ambiguousGateway.execute({ action: "peers" }, { sessionID: "session-a" }), /SELF_UNNAMED/);

  // Two panes report the same Agent Session id.
  cleanup();
  const duplicated = harness({
    panes: [
      { pane_id: "self", name: "self", cwd: SESSION_DIRECTORY, agent_session: { agent: "opencode", kind: "id", source: "herdr:opencode", value: "session-a" } },
      { pane_id: "other", name: "other", cwd: SESSION_DIRECTORY, agent_session: { agent: "opencode", kind: "id", source: "herdr:opencode", value: "session-a" } },
    ],
  });
  installRunner(duplicated.panes);
  const duplicatedGateway = await setup(duplicated);
  await assert.rejects(() => duplicatedGateway.execute({ action: "peers" }, { sessionID: "session-a" }), /SELF_UNNAMED/);

  // The session API itself fails: no fallback to the plugin location.
  cleanup();
  const unavailable = harness({ sessionError: true });
  installRunner(unavailable.panes);
  const unavailableGateway = await setup(unavailable);
  await assert.rejects(() => unavailableGateway.execute({ action: "peers" }, { sessionID: "session-a" }), /SELF_UNNAMED/);
});

test("OpenCode 2 reports NOT_IN_HERDR when the Herdr CLI is unavailable", async (t) => {
  t.after(cleanup);
  const fixture = harness();
  installRunner(fixture.panes, "unavailable");
  const gateway = await setup(fixture);
  await assert.rejects(() => gateway.execute({ action: "peers" }, { sessionID: "session-a" }), /NOT_IN_HERDR/);
});

test("OpenCode 2 send delivers the inbound wrapper to the resolved peer", async (t) => {
  t.after(cleanup);
  const fixture = harness({
    panes: [
      { pane_id: "self", name: "self", workspace_id: "ws-1", cwd: SESSION_DIRECTORY, agent_session: { agent: "opencode", kind: "id", source: "herdr:opencode", value: "session-a" } },
      { pane_id: "pane-peer", name: "peer", workspace_id: "ws-1", cwd: "/tmp/herdr-peer" },
    ],
  });
  installRunner(fixture.panes);
  const gateway = await setup(fixture);

  const sent = await gateway.execute({ action: "send", to: "peer", message: "done" }, { sessionID: "session-a" });
  const receipt = JSON.parse(sent.content ?? "{}");
  assert.equal(receipt.status, "sent");
  assert.equal(receipt.to, "peer");
  assert.equal(prompted.length, 1);
  assert.equal(prompted[0]!.to, "peer");
  assert.match(prompted[0]!.text, /herdr-link\/1/);
  assert.match(prompted[0]!.text, /"message":"done"/);

  await assert.rejects(() => gateway.execute({ action: "send", to: "peer" }, { sessionID: "session-a" }), /SEND_FAILED:.*message/);
});

test("OpenCode 2 close returns the canonical receipt and closes the resolved pane", async (t) => {
  t.after(cleanup);
  const fixture = harness({
    panes: [
      { pane_id: "self", name: "self", workspace_id: "ws-1", cwd: SESSION_DIRECTORY, agent_session: { agent: "opencode", kind: "id", source: "herdr:opencode", value: "session-a" } },
      { pane_id: "pane-peer", name: "peer", workspace_id: "ws-1", cwd: "/tmp/herdr-peer" },
    ],
  });
  installRunner(fixture.panes);
  const gateway = await setup(fixture);
  const closed = await gateway.execute({ action: "close", agent: "peer" }, { sessionID: "session-a" });
  assert.deepEqual(JSON.parse(closed.content ?? ""), { status: "closed", agent: "peer" });
  assert.deepEqual(closedPanes, ["pane-peer"]);
});

test("OpenCode 2 starts an Agent through the attributed pane", async (t) => {
  t.after(cleanup);
  const fixture = harness();
  installRunner(fixture.panes);
  const gateway = await setup(fixture);
  const started = await gateway.execute(
    { action: "start", name: "worker", kind: "pi", args: ["--model", "x"] },
    { sessionID: "session-a" },
  );
  assert.deepEqual(JSON.parse(started.content ?? ""), {
    status: "started",
    agent: "worker",
    kind: "pi",
    cwd: "/worktrees/slice-a",
    foreground_cwd: "/worktrees/slice-a",
  });
});

test("OpenCode 2 rejects an unsupported action", async (t) => {
  t.after(cleanup);
  const fixture = harness();
  installRunner(fixture.panes);
  const gateway = await setup(fixture);
  await assert.rejects(
    () => gateway.execute({ action: "bogus" }, { sessionID: "session-a" }),
    /INVALID_ACTION: unsupported action "bogus"/,
  );
});

test("OpenCode 2 resolves configured start from the session directory, not the plugin location", async (t) => {
  t.after(cleanup);
  const pluginDirectory = mkdtempSync(join(tmpdir(), "herdr-plugin-location-"));
  const sessionDirectory = mkdtempSync(join(tmpdir(), "herdr-session-project-"));
  t.after(() => rmSync(pluginDirectory, { recursive: true, force: true }));
  t.after(() => rmSync(sessionDirectory, { recursive: true, force: true }));

  // A valid configuration exists only under the plugin location; the session
  // directory stays empty. START_CONFIG_NOT_FOUND therefore proves the lookup
  // used the session directory.
  const pluginConfigDirectory = join(pluginDirectory, ".agents");
  mkdirSync(pluginConfigDirectory, { recursive: true });
  writeFileSync(
    join(pluginConfigDirectory, "agent_config.json"),
    JSON.stringify({ agents: { helper: { placement: { mode: "new_tab" }, variants: [{ kind: "pi", args: [] }] } } }),
  );

  const fixture = harness({
    pluginDirectory,
    sessions: { "session-a": { id: "session-a", location: { directory: sessionDirectory } } },
    panes: [
      {
        pane_id: "self",
        name: "self",
        workspace_id: "ws-1",
        cwd: sessionDirectory,
        agent_session: { agent: "opencode", kind: "id", source: "herdr:opencode", value: "session-a" },
      },
    ],
  });
  installRunner(fixture.panes);
  const gateway = await setup(fixture);
  await assert.rejects(
    () => gateway.execute({ action: "start", name: "worker", config_agent: "helper" }, { sessionID: "session-a" }),
    /START_CONFIG_NOT_FOUND/,
  );
});
