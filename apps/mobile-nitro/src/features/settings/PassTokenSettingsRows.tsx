import { minuteTick } from "@t3tools/client-runtime/clock";
import {
  MAX_PASS_TOKEN_MODELS,
  type EnvironmentId,
  type PassTokenSettings,
  type RuntimeMode,
  type ServerProvider,
} from "@t3tools/contracts";
import { passTokenModelQuota } from "@t3tools/shared/usageLimits";
import {
  PASS_TOKEN_COPY as copy,
  PASS_TOKEN_STRATEGIES,
  PASS_TOKEN_TOGGLE_FIELDS,
  passTokenRemainingText,
  passTokenBudgetLabel,
} from "@t3tools/shared/usageLimitsCopy";
import { useSyncExternalStore } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { useTheme } from "../../ui/theme.ts";
import { openModelPickerForDraft } from "../modelPicker/ModelPicker.tsx";
import { ChoiceRow, ToggleRow } from "./controls.tsx";

export function PassTokenSettingsRows({
  environmentId,
  settings,
  providers,
  runtimeMode,
  disabled,
  onChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly settings: PassTokenSettings;
  readonly providers: readonly ServerProvider[];
  readonly runtimeMode: RuntimeMode;
  readonly disabled: boolean;
  readonly onChange: (settings: PassTokenSettings) => void;
}) {
  const m = useMessages();
  const theme = useTheme();
  const now = Date.parse(
    useSyncExternalStore(minuteTick.subscribe, minuteTick.getSnapshot, minuteTick.getSnapshot) +
      ":00Z",
  );
  const patch = (values: Partial<PassTokenSettings>) => {
    if (!disabled) onChange({ ...settings, ...values });
  };
  const move = (index: number, nextIndex: number) => {
    const models = settings.models.slice();
    const model = models[index];
    if (model === undefined || nextIndex < 0 || nextIndex >= models.length) return;
    models.splice(index, 1);
    models.splice(nextIndex, 0, model);
    patch({ models });
  };
  const edit = (index: number) => {
    openModelPickerForDraft({
      environmentId,
      projectId: null,
      selection: settings.models[index] ?? null,
      runtimeMode,
      excludedInstanceIds: new Set(
        settings.models.flatMap((selection, i) => (i === index ? [] : [selection.instanceId])),
      ),
      onSelectModel: (selection) => {
        if (
          settings.models.some(
            (model, i) => i !== index && model.instanceId === selection.instanceId,
          )
        )
          return;
        const models = settings.models.slice();
        models[index] = selection;
        patch({ models });
      },
    });
  };
  return (
    <>
      <GroupedSection title={m(copy.title)} footer={m(copy.share)}>
        <ToggleRow
          title={m(copy.enable)}
          value={settings.enabled}
          disabled={disabled}
          onChange={(enabled) => patch({ enabled })}
        />
        {settings.enabled
          ? PASS_TOKEN_TOGGLE_FIELDS.map(({ key, label }) => (
              <ToggleRow
                key={key}
                title={m(label)}
                {...(key === "summarize" ? { description: m(copy.summarizeDescription) } : {})}
                value={settings[key]}
                disabled={disabled}
                onChange={(value) => patch({ [key]: value })}
              />
            ))
          : null}
      </GroupedSection>
      {settings.enabled ? (
        <>
          <GroupedSection title={m(copy.models)}>
            {settings.models.map((selection, index) => {
              const provider = providers.find(
                (candidate) => candidate.instanceId === selection.instanceId,
              );
              const remaining = passTokenModelQuota(
                provider,
                selection.model,
                now,
              )?.remainingPercent;
              return (
                <View key={selection.instanceId} layout={{ padding: 12, gap: 4 }}>
                  <Text color={theme.foreground} fontWeight="medium">
                    {provider?.displayName ?? selection.instanceId}
                  </Text>
                  <Text color={theme.muted} fontSize={13}>
                    {selection.model}
                  </Text>
                  <Text color={theme.muted} fontSize={13}>
                    {passTokenRemainingText(remaining, m)}
                  </Text>
                  <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                    <Button
                      compact
                      tone="text"
                      label={m(copy.change)}
                      disabled={disabled}
                      onPress={() => edit(index)}
                    />
                    <Button
                      compact
                      tone="text"
                      label={m(copy.up)}
                      disabled={disabled || index === 0}
                      onPress={() => move(index, index - 1)}
                    />
                    <Button
                      compact
                      tone="text"
                      label={m(copy.down)}
                      disabled={disabled || index === settings.models.length - 1}
                      onPress={() => move(index, index + 1)}
                    />
                    <Button
                      compact
                      tone="text"
                      label={m(copy.remove)}
                      disabled={disabled}
                      onPress={() =>
                        patch({ models: settings.models.filter((_, i) => i !== index) })
                      }
                    />
                  </View>
                </View>
              );
            })}
            {settings.models.length < MAX_PASS_TOKEN_MODELS ? (
              <View layout={{ padding: 8 }}>
                <Button
                  compact
                  tone="text"
                  label={m(copy.add)}
                  disabled={
                    disabled ||
                    providers.every((provider) =>
                      settings.models.some(
                        (selected) => selected.instanceId === provider.instanceId,
                      ),
                    )
                  }
                  onPress={() => edit(settings.models.length)}
                />
              </View>
            ) : null}
          </GroupedSection>
          <GroupedSection title={m(copy.threshold)} footer={m(copy.thresholdDescription)}>
            <View layout={{ padding: 8, flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Button
                compact
                tone="text"
                label={m(copy.decrease)}
                disabled={disabled || settings.thresholdPercent === 0}
                onPress={() => patch({ thresholdPercent: settings.thresholdPercent - 1 })}
              />
              <Text color={theme.foreground}>{String(settings.thresholdPercent) + "%"}</Text>
              <Button
                compact
                tone="text"
                label={m(copy.increase)}
                disabled={disabled || settings.thresholdPercent === 20}
                onPress={() => patch({ thresholdPercent: settings.thresholdPercent + 1 })}
              />
            </View>
          </GroupedSection>
          <GroupedSection title={m(copy.method)}>
            {PASS_TOKEN_STRATEGIES.map((option) => (
              <ChoiceRow
                key={option.value}
                title={m(option.label)}
                selected={settings.strategy === option.value}
                disabled={disabled}
                onPress={() => patch({ strategy: option.value })}
              />
            ))}
          </GroupedSection>
          <GroupedSection title={m(copy.budget)}>
            {([2_000, 4_000, 8_000, null] as const).map((value) => (
              <ChoiceRow
                key={String(value)}
                title={passTokenBudgetLabel(value, m)}
                selected={settings.contextBudget === value}
                disabled={disabled}
                onPress={() => patch({ contextBudget: value })}
              />
            ))}
          </GroupedSection>
        </>
      ) : null}
    </>
  );
}
