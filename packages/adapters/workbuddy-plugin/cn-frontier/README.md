# CN Frontier for WorkBuddy

Official WorkBuddy local plugin package for `cn-frontier`. It contains:

- a skill that tells the model when and how to use CN Frontier;
- a local stdio MCP connector (`frontier`) with routing, profile compilation, review gate, evidence check, delivery stamp, mode, profiles, benchmark summary, calculator and work preparation tools;
- a small launcher that binds the connector to one explicitly trusted project workspace.

## Install from a source checkout

Requirements: Node 22+, Python is only needed if you want to run WorkBuddy's bundled validator yourself.

```powershell
pnpm build
node scripts/install-workbuddy-plugin.mjs --workspace C:\path\to\your\project
```

`WORKBUDDY_CONFIG_DIR` overrides the default `~/.workbuddy` config directory. The project must already have `.cn-frontier.json` (run `cn-frontier init` in it first). The installer copies the plugin plus its bundled runtime into `$WORKBUDDY_CONFIG_DIR/plugins/marketplaces/workbuddy-plugins-local/cn-frontier`, updates that marketplace's `.codebuddy-plugin/marketplace.json`, and records the bound workspace in `~/.cn-frontier/workbuddy-workspace.json`.

The installer registers the plugin in the local marketplace but does not forge WorkBuddy's installed-plugin state. Open WorkBuddy's plugin market, find the local plugin and install/enable it (then start a new conversation or reconnect the connector if it was already open).

## Workspace binding and live review

WorkBuddy starts Agent Plugin MCP servers in the plugin directory. Because one installed plugin can be used with different projects, the launcher resolves its working directory from `CN_FRONTIER_WORKSPACE` or the binding file written by:

```powershell
cn-frontier workbuddy-bind --dir C:\path\to\project --review-mode fixture
```

`fixture` (default) runs local tests only; it can never certify a live cross-family review. Use `--review-mode live` only when the project has configured real model credentials and the user accepts possible model charges. The mode is stored per binding and can be overridden for one WorkBuddy process by `CN_FRONTIER_REVIEW_MODE`.

To move the plugin to another project, run `workbuddy-bind` again and reconnect the connector or start a new conversation. To use an environment override instead of the binding file, set `CN_FRONTIER_WORKSPACE` to an absolute project directory before starting WorkBuddy.

## Bare-answer mode (save quota)

```powershell
cn-frontier mode bare      # direct answers only in this workspace
cn-frontier mode guarded   # restore the review workflow
cn-frontier mode status
```

In WorkBuddy, the same switch is available through the `frontier_mode` MCP tool. Bare mode is shared with the workspace's `.cn-frontier/mode.json`, so DSH and WorkBuddy agree on the same project. While bare mode is on, the plugin returns bare-answer labels and refuses reviews, evidence checks and billable operations.

## What is verified and what is not

The package is validated against WorkBuddy 5.13.2's bundled `skill-plugin-creator` validator. WorkBuddy local plugins do not support hooks or a chat-badge slot, so unlike the DSH desktop bundle this plugin cannot automatically label every answer or intercept turn end. Labels are reported when the skill calls `frontier_delivery_stamp`; the skill explicitly forbids claiming review without tool evidence.

Check the local installation, binding, credentials and optional connectivity:

```powershell
cn-frontier doctor --target workbuddy
cn-frontier doctor --target workbuddy --probe
```

The report separates plugin files/registration, workspace binding, configured credentials and an optional one-request live probe. A positive lower layer never upgrades a higher one.

## Uninstall

Remove the plugin in WorkBuddy's plugin market, then delete `$WORKBUDDY_CONFIG_DIR/plugins/marketplaces/workbuddy-plugins-local/cn-frontier` (or the whole local marketplace if it only contains this plugin). The workspace binding is `~/.cn-frontier/workbuddy-workspace.json`; `.cn-frontier/mode.json` inside a project is its local mode setting.
