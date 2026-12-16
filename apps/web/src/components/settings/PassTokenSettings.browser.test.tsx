import {
  DEFAULT_UNIFIED_SETTINGS,
  type PassTokenSettings,
  ServerProvider,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { SettingsSection } from "./settingsLayout";
import { CLAUDE_PROVIDER, CODEX_PROVIDER, ENVIRONMENT_ID } from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { PassTokenEditor } from "./PassTokenSettings";

it("enables, orders, tunes and disables automatic account switching", async () => {
  const decodeProvider = Schema.decodeUnknownSync(ServerProvider);
  const codex = decodeProvider({
    skills: [],
    slashCommands: [],
    ...CODEX_PROVIDER,
    displayName: "Codex Work",
  });
  const claude = decodeProvider({
    skills: [],
    ...CLAUDE_PROVIDER,
    slashCommands: [],
    displayName: "Claude Personal",
  });
  const codexSelection = { instanceId: codex.instanceId, model: codex.models[0]!.slug };
  const claudeSelection = { instanceId: claude.instanceId, model: claude.models[0]!.slug };

  function Editor() {
    const [passToken, setPassToken] = useState<PassTokenSettings>({
      ...DEFAULT_UNIFIED_SETTINGS.passToken,
      models: [codexSelection, claudeSelection],
    });
    return (
      <main className="mx-auto max-w-3xl p-6">
        <SettingsSection title="PassToken">
          <PassTokenEditor
            environmentId={ENVIRONMENT_ID}
            settings={{ ...DEFAULT_UNIFIED_SETTINGS, passToken }}
            providers={[codex, claude]}
            onChange={setPassToken}
          />
        </SettingsSection>
      </main>
    );
  }

  await using screen = await render(<Editor />);
  const enabled = screen.getByRole("switch", { name: "Enable automatic switching" });
  const threshold = screen.getByRole("combobox", { name: "Remaining usage threshold" });
  const claudeUp = screen.getByRole("button", { name: "Move Claude Personal up" });
  await expect.element(threshold).not.toBeInTheDocument();
  await enabled.click();
  await expect.element(threshold).toHaveTextContent("5%");
  await claudeUp.click();
  await expect.element(claudeUp).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Move Codex Work down" })).toBeDisabled();
  await threshold.click();
  await page.getByRole("option", { name: "10%", exact: true }).click();
  await expect.element(threshold).toHaveTextContent("10%");
  await enabled.click();
  await expect.element(threshold).not.toBeInTheDocument();
  await enabled.click();
  await expect.element(threshold).toHaveTextContent("10%");
  await expect.element(claudeUp).toBeDisabled();

  await screen.getByRole("button", { name: "Remove Claude Personal" }).click();
  await expect.element(claudeUp).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Add account and model" }).click();
  await page.getByRole("option", { name: "Claude Opus 4.6", exact: false }).click();
  await expect.element(claudeUp).toBeEnabled();
});
