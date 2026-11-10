/** Herdr Link OpenCode 2 adapter. V1 adapter stays in src/opencode.ts. */
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import type { Plugin as OpenCode2Plugin } from "@opencode/plugin/promise/plugin";

import {
  closeAgentPane,
  listLiveAgentRecords,
  listPeers,
  sendMessage,
  startAgent,
  type HerdrScope,
} from "./herdr.ts";
import {
  COMMUNICATION_CONTRACT,
  HERDR_LINK_GATEWAY,
  HerdrLinkError,
  START_TOOL_DESCRIPTION,
  formatAgentFacingError,
  type LinkErrorCode,
  type StartAgentInput,
} from "./protocol.ts";

const GATEWAY_PRESENTATION_APPENDIX = `In this runtime the active Herdr Link capabilities are dispatched through the single herdr_link gateway.
- Use herdr_link with action "start": ${START_TOOL_DESCRIPTION}
- Use herdr_link with action "peers" to list live same-workspace agents.
- Use herdr_link with action "send" with to and message to deliver an inter-agent message or ordinary reply.
- Use herdr_link with action "close" and an Agent Name to close the explicitly named pane. The caller owns the lifecycle decision; Herdr Link only performs the close. Invoke it as a standalone later tool step after any earlier Herdr Link operation has completed. Closing sends no message.`;
const GATEWAY_CONTRACT = `${COMMUNICATION_CONTRACT}\n\n${GATEWAY_PRESENTATION_APPENDIX}`;

const INPUT_SCHEMA = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["start", "peers", "send", "close"], description: "Operation, omitted to activate this session." },
    to: { type: "string", description: "Target Agent Name for send." },
    message: { type: "string", description: "Message content for send." },
    agent: { type: "string", description: "Agent Name for close." },
    name: { type: "string", description: "New Agent Name for start." },
    with: { type: "string", description: "Existing Agent Name to co-locate with for start." },
    cwd: { type: "string", description: "Working directory for start in a new tab." },
    config_agent: { type: "string", description: "Configured Agent key for start." },
    kind: { type: "string", description: "Explicit Agent kind for start." },
    args: { type: "array", items: { type: "string" }, description: "Complete explicit Agent arguments for start." },
  },
  additionalProperties: false,
} as const;

type GatewayInput = {
  action?: "start" | "peers" | "send" | "close";
  to?: string;
  message?: string;
  agent?: string;
  name?: string;
  with?: string;
  cwd?: string;
  config_agent?: string;
  kind?: string;
  args?: string[];
};

function failWith(error: unknown, fallback: LinkErrorCode): never {
  throw new Error(formatAgentFacingError(error, fallback), { cause: error });
}

function jsonResult(value: object): { content: string } {
  return { content: JSON.stringify(value) };
}

/** Absolute, symlink-resolved, Windows-case-folded directory for identity comparison. */
function normalizeDirectory(directory: string): string {
  let normalized: string;
  try {
    normalized = realpathSync.native(resolve(directory));
  } catch {
    normalized = resolve(directory);
  }
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

/** All live directory facts a pane exposes, normalized for comparison. */
function paneDirectories(pane: { cwd?: string; foreground_cwd?: string }): string[] {
  return [pane.cwd, pane.foreground_cwd]
    .filter((value): value is string => typeof value === "string" && value.length > 0)
    .map(normalizeDirectory);
}

/** Bounded ancestry walk: a subagent child session belongs to its root's pane. */
const MAX_SESSION_ANCESTRY = 32;

type SessionAttribution = { rootSessionID: string; directory: string };
type SessionScope = { scope: HerdrScope; directory: string };

/** The public V2 API accepts an id/setup object without a runtime SDK import. */
export const herdrLinkV2Plugin: OpenCode2Plugin = {
  id: "herdr-link",
  async setup(ctx) {
    const activatedSessions = new Set<string>();

    const readSession = async (sessionID: string) => {
      try {
        return await ctx.session.get({ sessionID });
      } catch {
        return undefined;
      }
    };

    /**
     * Session attribution (PROTOCOL.md §6.1, session-attributed grade). Reads
     * the calling session's project directory and walks `parentID` to the root
     * session — the session whose pane occupancy Herdr publishes. Never falls
     * back to the plugin location or the server's working directory.
     */
    const readSessionAttribution = async (sessionID: string): Promise<SessionAttribution> => {
      let session = await readSession(sessionID);
      if (!session) {
        throw new HerdrLinkError("SELF_UNNAMED", "calling session could not be resolved");
      }
      const rawDirectory = session.location?.directory;
      if (typeof rawDirectory !== "string" || rawDirectory.length === 0) {
        throw new HerdrLinkError("SELF_UNNAMED", "session project directory could not be resolved");
      }
      const seen = new Set<string>([session.id]);
      let rootSessionID = session.id;
      for (let depth = 0; depth < MAX_SESSION_ANCESTRY; depth += 1) {
        const parentID = session.parentID;
        if (!parentID || seen.has(parentID)) break;
        seen.add(parentID);
        const parent = await readSession(parentID);
        if (!parent) break;
        session = parent;
        rootSessionID = parent.id;
      }
      return { rootSessionID, directory: normalizeDirectory(rawDirectory) };
    };

    /**
     * Resolves the caller pane for one session, fresh on every call:
     * 1. exact — a live `opencode` agent whose reported Agent Session id is the
     *    session's root id (published by Herdr's opencode TUI integration);
     * 2. fallback — exactly one live pane whose directory facts equal the
     *    session project directory.
     * Zero or several matches fail closed; the caller is never guessed, and a
     * shared server can attribute several sessions to different panes.
     */
    const resolveSessionScope = async (sessionID: string): Promise<SessionScope> => {
      const attribution = await readSessionAttribution(sessionID);
      // Pane-agnostic transport: the shared plugin host has no HERDR_* env.
      const agents = await listLiveAgentRecords({});

      const exact = agents.filter(
        (agent) =>
          agent.agent_session?.agent === "opencode" &&
          agent.agent_session.kind === "id" &&
          agent.agent_session.source === "herdr:opencode" &&
          agent.agent_session.value === attribution.rootSessionID,
      );
      if (exact.length > 1) {
        throw new HerdrLinkError("SELF_UNNAMED", "session is reported by more than one live pane");
      }
      const attributed = exact[0];
      if (attributed) {
        return { scope: { pane: attributed.pane_id }, directory: attribution.directory };
      }

      const byDirectory = agents.filter((agent) =>
        paneDirectories(agent).includes(attribution.directory),
      );
      const single = byDirectory.length === 1 ? byDirectory[0] : undefined;
      if (!single) {
        throw new HerdrLinkError(
          "SELF_UNNAMED",
          "session does not attribute to exactly one live Herdr pane",
        );
      }
      return { scope: { pane: single.pane_id }, directory: attribution.directory };
    };

    await ctx.tool.transform((editor) => {
      editor.add({
        name: HERDR_LINK_GATEWAY,
        description:
          "Herdr Link cross-agent control gateway (herdr-link/1). Activate only when the user explicitly asks to use Herdr or when handling an inbound Herdr Link message. " +
          'Call once with no arguments {} to activate Herdr Link for this session; the response lists capabilities. ' +
          'Then pass action "start" with name and either config_agent or complete kind + args (with to co-locate with a live agent, cwd for a new-tab working directory), ' +
          'action "peers" to list live agents, action "send" with to + message, or action "close" with agent as a standalone later step. Closing never sends a message.',
        input: INPUT_SCHEMA,
        // Listed directly for the model. Plugin tools default to the Code Mode
        // catalog only, which the model cannot reach before it knows the name.
        options: { codemode: false },
        async execute(rawInput, context) {
          const input = rawInput as GatewayInput;
          activatedSessions.add(context.sessionID);

          if (input.action === undefined) {
            try {
              await resolveSessionScope(context.sessionID);
              return jsonResult({ status: "active", capabilities: ["start", "peers", "send", "close"] });
            } catch (error) {
              failWith(error, "NOT_IN_HERDR");
            }
          }
          if (input.action === "start") {
            const startInput = Object.fromEntries(Object.entries(input).filter(([key]) => key !== "action"));
            try {
              const { scope, directory } = await resolveSessionScope(context.sessionID);
              return jsonResult(
                await startAgent(startInput as unknown as StartAgentInput, {
                  contextDirectory: directory,
                  scope,
                }),
              );
            } catch (error) {
              failWith(error, "START_FAILED");
            }
          }
          if (input.action === "peers") {
            try {
              const { scope } = await resolveSessionScope(context.sessionID);
              return jsonResult(await listPeers(scope));
            } catch (error) {
              failWith(error, "NOT_IN_HERDR");
            }
          }
          if (input.action === "send") {
            if (typeof input.to !== "string" || !input.to) {
              failWith(new HerdrLinkError("SEND_FAILED", '"to" must be a non-empty string'), "SEND_FAILED");
            }
            if (typeof input.message !== "string" || !input.message) {
              failWith(new HerdrLinkError("SEND_FAILED", '"message" must be a non-empty string'), "SEND_FAILED");
            }
            try {
              const { scope } = await resolveSessionScope(context.sessionID);
              const envelope = await sendMessage(input.to, input.message, scope);
              return jsonResult({ status: "sent", id: envelope.id, to: envelope.to });
            } catch (error) {
              failWith(error, "SEND_FAILED");
            }
          }
          if (input.action === "close") {
            if (typeof input.agent !== "string" || !input.agent) {
              failWith(new HerdrLinkError("CLOSE_FAILED", '"agent" must be a non-empty string'), "CLOSE_FAILED");
            }
            try {
              const { scope } = await resolveSessionScope(context.sessionID);
              return jsonResult(await closeAgentPane(input.agent, scope));
            } catch (error) {
              failWith(error, "CLOSE_FAILED");
            }
          }
          throw new Error(`INVALID_ACTION: unsupported action "${String(input.action)}"`);
        },
      });
    });

    await ctx.session.hook("context", (event) => {
      if (!activatedSessions.has(event.sessionID)) return;
      if (!event.system.some((item) => item.type === "text" && item.text === GATEWAY_CONTRACT)) {
        event.system.push({ type: "text", text: GATEWAY_CONTRACT });
      }
    });
  },
};

export default herdrLinkV2Plugin;
