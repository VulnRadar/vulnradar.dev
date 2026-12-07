/**
 * Tools that answer from facts computed in code (plans and limits, product
 * facts) rather than from the knowledge files or the reader's own account.
 *
 * Empty on purpose for now. The registry in tools.ts composes this module
 * beside knowledge-tools.ts and account-tools.ts, so the clusters that add
 * get_plans and get_product_facts each own their module alone instead of
 * editing the registry.
 */
export const FACT_TOOL_NAMES: readonly [] = [];

export function buildFactTools() {
  return {};
}
