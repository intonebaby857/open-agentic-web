// Registers Long-Tail Due Diligence's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the
// names in "actions.agentTools" become model tools, called website_<name>.
//
// Each action wraps a method on the page object page.js exports, so the
// assistant and the page's own Run button share one set of rules. This
// module imports page.js by the same URL index.html loads it from, so
// both use the same page state.
//
// Both actions are read-only (effect "read"), so no confirmation dialog
// is needed. Operations refuse bad input by returning {ok: false, reason}
// and change nothing then; they never throw a raw error at the model.
import { page } from './page.js';

/**
 * Describes the page's operations as actions the agents can call.
 *
 * The runtime checks arguments against inputSchema before execute runs.
 */
class DueDiligenceActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(DueDiligenceActions.analyzeTokenAction());
    actions.register(DueDiligenceActions.getLastReportAction());
  }

  /**
   * Describe the read action that analyzes one token.
   *
   * :return: The action definition.
   */
  static analyzeTokenAction() {
    return {
      name: 'analyze_token',
      description: 'Analyze one Solana token and return its compact due-diligence report: risk score and band, red flags, market data, supply and mint/freeze authorities, holder concentration when available, and the list of checks that could not be run. Call it before answering about a token, and again in each turn that needs fresh data: the visitor can also use the page. Holder concentration is available only when the visitor has typed their own RPC address into the page RPC field; without it, holders reads available false and the missing list says why. Returns ok false with a reason when the token cannot be resolved to a Solana mint address.',
      effect: 'read',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['token'],
        properties: {
          token: {
            type: 'string',
            minLength: 1,
            maxLength: 100,
            description: 'A Solana mint address (32 to 44 characters) or a ticker symbol, exactly as the visitor wrote it.',
          },
        },
      },
      execute: DueDiligenceActions.analyzeToken,
    };
  }

  /**
   * Analyze one token through the page's own analysis.
   *
   * :param args: The validated arguments with the token.
   * :return: The compact report, or {ok: false, reason} when the token
   *   cannot be resolved. Never throws a raw error at the model.
   */
  static async analyzeToken(args) {
    try {
      const { compact } = await page.analyzeToken(args.token);
      return compact;
    } catch (e) {
      return { ok: false, reason: page.scrubError(e && e.message ? e.message : 'analysis failed') };
    }
  }

  /**
   * Describe the read action that returns the last report.
   *
   * :return: The action definition.
   */
  static getLastReportAction() {
    return {
      name: 'get_last_report',
      description: 'Return the last analyze_token result in this tab, without re-running the analysis. Use it when the visitor asks about the same token again. Returns ok false with a reason when no report has been run yet.',
      effect: 'read',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      execute: DueDiligenceActions.getLastReport,
    };
  }

  /**
   * Return the last compact report, or a refusal when there is none.
   *
   * :return: The last report, or {ok: false, reason: "no report yet"}.
   */
  static getLastReport() {
    return page.getLastReport();
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = DueDiligenceActions.registerActions;
