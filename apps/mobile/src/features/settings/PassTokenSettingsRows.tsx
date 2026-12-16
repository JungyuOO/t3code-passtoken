import { minuteTick } from "@t3tools/client-runtime/clock";
import {
  isProviderAvailable,
  MAX_PASS_TOKEN_MODELS,
  type PassTokenSettings,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { pickModelSelection } from "@t3tools/shared/model";
import { passTokenModelQuota } from "@t3tools/shared/usageLimits";
import {
  PASS_TOKEN_COPY as copy,
  PASS_TOKEN_STRATEGIES,
  PASS_TOKEN_TOGGLE_FIELDS,
  passTokenRemainingText,
  passTokenBudgetLabel,
} from "@t3tools/shared/usageLimitsCopy";
import { useMessages } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

export function PassTokenSettingsRows({
  settings,
  providers,
  disabled,
  onChange,
}: {
  readonly settings: PassTokenSettings;
  readonly providers: readonly ServerProvider[];
  readonly disabled: boolean;
  readonly onChange: (settings: PassTokenSettings) => void;
}) {
  const m = useMessages();
  const [modelIndex, setModelIndex] = useState<number | null>(null);
  const [pickedProvider, setPickedProvider] = useState<ProviderInstanceId | null>(null);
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
    setModelIndex(null);
    models.splice(index, 1);
    models.splice(nextIndex, 0, model);
    patch({ models });
  };
  const edit = (index: number) => {
    setModelIndex(index);
    setPickedProvider(null);
  };
  const available = providers.filter(
    (provider) =>
      provider.enabled &&
      provider.installed &&
      isProviderAvailable(provider) &&
      provider.auth.status !== "unauthenticated" &&
      provider.models.length > 0 &&
      !settings.models.some(
        (model, index) => model.instanceId === provider.instanceId && index !== modelIndex,
      ),
  );
  const provider = available.find((entry) => entry.instanceId === pickedProvider);
  return (
    <View className="gap-4">
      <SettingsSection title={m(copy.title)} footer={m(copy.share)}>
        <SettingsSwitchRow
          label={m(copy.enable)}
          value={settings.enabled}
          disabled={disabled}
          onValueChange={(enabled) => patch({ enabled })}
        />
        {settings.enabled
          ? PASS_TOKEN_TOGGLE_FIELDS.map(({ key, label }) => (
              <SettingsSwitchRow
                key={key}
                label={m(label)}
                {...(key === "summarize" ? { subtitle: m(copy.summarizeDescription) } : {})}
                value={settings[key]}
                disabled={disabled}
                onValueChange={(value) => patch({ [key]: value })}
              />
            ))
          : null}
      </SettingsSection>
      {settings.enabled ? (
        <>
          <SettingsSection title={m(copy.models)}>
            {settings.models.map((selection, index) => {
              const source = providers.find(
                (candidate) => candidate.instanceId === selection.instanceId,
              );
              const remaining = passTokenModelQuota(source, selection.model, now)?.remainingPercent;
              const label = source?.displayName ?? selection.instanceId;
              return (
                <View
                  key={selection.instanceId}
                  className="gap-1 border-b border-border-subtle p-3"
                >
                  <Text className="text-base font-t3-medium text-foreground">{label}</Text>
                  <Text className="text-sm text-foreground-muted">{selection.model}</Text>
                  <Text className="text-sm text-foreground-muted">
                    {passTokenRemainingText(remaining, m)}
                  </Text>
                  <View className="flex-row flex-wrap gap-1">
                    <Button
                      size="compact"
                      tone="text"
                      label={m(copy.change)}
                      disabled={disabled}
                      onPress={() => edit(index)}
                    />
                    <Button
                      size="compact"
                      tone="text"
                      label={m(copy.up)}
                      disabled={disabled || index === 0}
                      onPress={() => move(index, index - 1)}
                    />
                    <Button
                      size="compact"
                      tone="text"
                      label={m(copy.down)}
                      disabled={disabled || index === settings.models.length - 1}
                      onPress={() => move(index, index + 1)}
                    />
                    <Button
                      size="compact"
                      tone="text"
                      label={m(copy.remove)}
                      disabled={disabled}
                      onPress={() => {
                        setModelIndex(null);
                        patch({ models: settings.models.filter((_, i) => i !== index) });
                      }}
                    />
                  </View>
                </View>
              );
            })}
            {settings.models.length < MAX_PASS_TOKEN_MODELS ? (
              <Button
                size="compact"
                tone="text"
                label={m(copy.add)}
                disabled={
                  disabled ||
                  providers.every((provider) =>
                    settings.models.some((selected) => selected.instanceId === provider.instanceId),
                  )
                }
                onPress={() => edit(settings.models.length)}
              />
            ) : null}
            {modelIndex !== null ? (
              <View className="gap-1 p-2">
                <Text className="px-2 text-sm text-foreground-muted">{m(copy.selectAccount)}</Text>
                <Button
                  size="compact"
                  tone="text"
                  label={m(copy.cancel)}
                  onPress={() => setModelIndex(null)}
                />
                {available.map((entry) => (
                  <ListChoiceRow
                    key={entry.instanceId}
                    label={entry.displayName ?? entry.instanceId}
                    selected={entry.instanceId === pickedProvider}
                    disabled={disabled}
                    onPress={() => setPickedProvider(entry.instanceId)}
                  />
                ))}
                {provider?.models.map((model) => (
                  <ListChoiceRow
                    key={model.slug}
                    label={model.name}
                    selected={settings.models[modelIndex]?.model === model.slug}
                    disabled={disabled}
                    onPress={() => {
                      const models = settings.models.slice();
                      models[modelIndex] = pickModelSelection(
                        models[modelIndex],
                        provider.instanceId,
                        model.slug,
                      );
                      patch({ models });
                      setModelIndex(null);
                    }}
                  />
                ))}
              </View>
            ) : null}
          </SettingsSection>
          <SettingsSection title={m(copy.threshold)} footer={m(copy.thresholdDescription)}>
            <View className="flex-row flex-wrap items-center gap-2 px-3 py-2">
              <Button
                size="compact"
                tone="text"
                label="−"
                accessibilityLabel={m(copy.decrease)}
                disabled={disabled || settings.thresholdPercent === 0}
                onPress={() => patch({ thresholdPercent: settings.thresholdPercent - 1 })}
              />
              <Text className="text-base text-foreground">{settings.thresholdPercent}%</Text>
              <Button
                size="compact"
                tone="text"
                label="+"
                accessibilityLabel={m(copy.increase)}
                disabled={disabled || settings.thresholdPercent === 20}
                onPress={() => patch({ thresholdPercent: settings.thresholdPercent + 1 })}
              />
            </View>
          </SettingsSection>
          <SettingsSection title={m(copy.method)}>
            {PASS_TOKEN_STRATEGIES.map((option) => (
              <ListChoiceRow
                key={option.value}
                label={m(option.label)}
                selected={settings.strategy === option.value}
                disabled={disabled}
                onPress={() => patch({ strategy: option.value })}
              />
            ))}
          </SettingsSection>
          <SettingsSection title={m(copy.budget)}>
            {([2_000, 4_000, 8_000, null] as const).map((value) => (
              <ListChoiceRow
                key={String(value)}
                label={passTokenBudgetLabel(value, m)}
                selected={settings.contextBudget === value}
                disabled={disabled}
                onPress={() => patch({ contextBudget: value })}
              />
            ))}
          </SettingsSection>
        </>
      ) : null}
    </View>
  );
}
