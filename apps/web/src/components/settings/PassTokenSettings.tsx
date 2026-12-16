import {
  AuthOrchestrationOperateScope,
  MAX_PASS_TOKEN_MODELS,
  type EnvironmentId,
  type ModelSelection,
  type PassTokenSettings as PassTokenConfig,
  type ServerProvider,
  type UnifiedSettings,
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
import { useMessages, msg } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, GripVerticalIcon, XIcon } from "lucide-react";
import { useRef } from "react";

import { useEnvironmentProviders } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { useNowMinute } from "../../hooks/useNowMinute";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsRow, SettingsSection, useSettingsControlLock } from "./settingsLayout";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const KEYS = ["passToken"] as const;
const contextBudgets = [2_000, 4_000, 8_000] as const;
const thresholds = Array.from({ length: 21 }, (_, i) => i);

export function PassTokenSettings() {
  const m = useMessages();
  const { target, environments, scope } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const providers = useEnvironmentProviders();
  const availability = useSettingsControlLock({ serverScoped: true, settingKeys: KEYS });
  const isProject = scope.kind === "project" || scope.kind === "checkout";
  const selected = !isProject && environments.length === 1 ? target : null;
  const canOperate = useEnvironmentScope(
    selected?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  if (isProject) return null;
  return (
    <SettingsSection id="pass-token" title={m(copy.title)}>
      {selected === null ? (
        <SettingsRow title={m(copy.environment)} />
      ) : (
        <PassTokenEditor
          environmentId={selected.environmentId}
          settings={settings}
          providers={providers.get(selected.environmentId) ?? EMPTY_SERVER_PROVIDERS}
          disabled={!availability.writable || !canOperate}
          disabledReason={availability.reason ?? (!canOperate ? m(copy.permission) : undefined)}
          onChange={(passToken) => updateSettings({ passToken })}
        />
      )}
    </SettingsSection>
  );
}

export function PassTokenEditor({
  environmentId,
  settings,
  providers,
  disabled = false,
  disabledReason,
  onChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly settings: UnifiedSettings;
  readonly providers: readonly ServerProvider[];
  readonly disabled?: boolean;
  readonly disabledReason?: string | undefined;
  readonly onChange: (settings: PassTokenConfig) => void;
}) {
  const m = useMessages();
  const { passToken } = settings;
  const dragIndex = useRef<number | null>(null);
  const now = Date.parse(useNowMinute() + ":00Z");
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const patch = (partial: Partial<PassTokenConfig>) => {
    if (!disabled) onChange({ ...passToken, ...partial });
  };
  const move = (from: number, to: number) => {
    const model = passToken.models[from];
    if (model === undefined || from === to || to < 0 || to >= passToken.models.length) return;
    const models = passToken.models.slice();
    models.splice(from, 1);
    models.splice(to, 0, model);
    patch({ models });
  };
  const pick = (index: number, previous?: ModelSelection) => {
    const options = entries.filter(
      (entry) =>
        !passToken.models.some((model, i) => i !== index && model.instanceId === entry.instanceId),
    );
    const active = previous?.instanceId ?? options[0]?.instanceId;
    if (active === undefined || options.length === 0) return null;
    return (
      <ProviderModelPicker
        environmentId={environmentId}
        activeInstanceId={active}
        model={previous?.model ?? ""}
        lockedProvider={null}
        instanceEntries={options}
        modelOptionsByInstance={getCustomModelOptionsByInstance(
          settings,
          providers,
          active,
          previous?.model,
        )}
        disabled={disabled}
        triggerClassName="max-w-full"
        triggerAriaLabel={m(previous ? copy.change : copy.add)}
        {...(previous ? {} : { triggerLabel: m(copy.add) })}
        onInstanceModelChange={(instanceId, model) => {
          if (passToken.models.some((entry, i) => i !== index && entry.instanceId === instanceId))
            return;
          const next = pickModelSelection(previous ?? null, instanceId, model);
          patch({
            models:
              previous === undefined
                ? [...passToken.models, next]
                : passToken.models.map((entry, i) => (i === index ? next : entry)),
          });
        }}
      />
    );
  };

  return (
    <>
      <SettingsRow
        title={m(copy.enable)}
        description={disabledReason ?? m(copy.share)}
        control={
          <Switch
            aria-label={m(copy.enable)}
            checked={passToken.enabled}
            disabled={disabled}
            onCheckedChange={(enabled) => patch({ enabled })}
          />
        }
      />
      {passToken.enabled ? (
        <>
          <SettingsRow title={m(copy.models)}>
            <div className="mt-2 space-y-2">
              {passToken.models.length > 0 ? (
                <ol className="space-y-1">
                  {passToken.models.map((selection, index) => {
                    const provider = providers.find(
                      (entry) => entry.instanceId === selection.instanceId,
                    );
                    const remaining = passTokenModelQuota(
                      provider,
                      selection.model,
                      now,
                    )?.remainingPercent;
                    const account = provider?.displayName ?? selection.instanceId;
                    return (
                      <li
                        key={selection.instanceId}
                        className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border/60 px-2 py-1.5"
                        draggable={!disabled && passToken.models.length > 1}
                        onDragStart={(event) => {
                          dragIndex.current = index;
                          event.dataTransfer.effectAllowed = "move";
                        }}
                        onDragEnd={() => {
                          dragIndex.current = null;
                        }}
                        onDragOver={(event) => {
                          if (dragIndex.current !== null) event.preventDefault();
                        }}
                        onDrop={(event) => {
                          if (dragIndex.current === null) return;
                          event.preventDefault();
                          move(dragIndex.current, index);
                          dragIndex.current = null;
                        }}
                      >
                        <div className="flex w-full min-w-0 items-center gap-1.5 @min-[32rem]/settings-row:w-auto @min-[32rem]/settings-row:flex-1">
                          <GripVerticalIcon
                            aria-hidden
                            className="size-4 shrink-0 text-muted-foreground"
                          />
                          <div className="min-w-0 flex-1 text-sm">
                            <div className="truncate font-medium">{account}</div>
                            <div className="text-xs text-muted-foreground">
                              {passTokenRemainingText(remaining, m)}
                            </div>
                          </div>
                        </div>
                        <div className="flex w-full min-w-0 items-center justify-between gap-1.5 @min-[32rem]/settings-row:w-auto">
                          <div className="min-w-0 flex-1 @min-[32rem]/settings-row:flex-none">
                            {pick(index, selection)}
                          </div>
                          <div className="flex shrink-0 items-center gap-0.5">
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={m(msg`Move ${{ account }} up`)}
                              disabled={disabled || index === 0}
                              onClick={() => move(index, index - 1)}
                            >
                              <ArrowUpIcon />
                            </Button>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={m(msg`Move ${{ account }} down`)}
                              disabled={disabled || index === passToken.models.length - 1}
                              onClick={() => move(index, index + 1)}
                            >
                              <ArrowDownIcon />
                            </Button>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={m(msg`Remove ${{ account }}`)}
                              disabled={disabled}
                              onClick={() =>
                                patch({ models: passToken.models.filter((_, i) => i !== index) })
                              }
                            >
                              <XIcon />
                            </Button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              ) : null}
              {passToken.models.length < MAX_PASS_TOKEN_MODELS
                ? pick(passToken.models.length)
                : null}
            </div>
          </SettingsRow>
          <SettingsRow
            title={m(copy.threshold)}
            description={m(copy.thresholdDescription)}
            control={
              <Select
                value={passToken.thresholdPercent}
                disabled={disabled}
                onValueChange={(thresholdPercent) => {
                  if (thresholdPercent !== null) patch({ thresholdPercent });
                }}
              >
                <SelectTrigger aria-label={m(copy.threshold)}>
                  <SelectValue>{passToken.thresholdPercent}%</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end">
                  {thresholds.map((value) => (
                    <SelectItem key={value} value={value}>
                      {value}%
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            title={m(copy.method)}
            control={
              <Select
                value={passToken.strategy}
                disabled={disabled}
                onValueChange={(strategy) => {
                  if (strategy !== null) patch({ strategy });
                }}
              >
                <SelectTrigger aria-label={m(copy.method)}>
                  <SelectValue>
                    {m(
                      PASS_TOKEN_STRATEGIES.find((item) => item.value === passToken.strategy)!
                        .label,
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end">
                  {PASS_TOKEN_STRATEGIES.map((choice) => (
                    <SelectItem key={choice.value} value={choice.value}>
                      {m(choice.label)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            title={m(copy.budget)}
            control={
              <Select
                value={String(passToken.contextBudget ?? "default")}
                disabled={disabled}
                onValueChange={(value) => {
                  if (value !== null)
                    patch({
                      contextBudget:
                        contextBudgets.find((budget) => String(budget) === value) ?? null,
                    });
                }}
              >
                <SelectTrigger aria-label={m(copy.budget)}>
                  <SelectValue>{passTokenBudgetLabel(passToken.contextBudget, m)}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end">
                  {contextBudgets.map((value) => (
                    <SelectItem key={value} value={String(value)}>
                      {passTokenBudgetLabel(value, m)}
                    </SelectItem>
                  ))}
                  <SelectItem value="default">{m(copy.defaultBudget)}</SelectItem>
                </SelectPopup>
              </Select>
            }
          />
          {PASS_TOKEN_TOGGLE_FIELDS.map(({ key, label }) => (
            <SettingsRow
              key={key}
              title={m(label)}
              description={key === "summarize" ? m(copy.summarizeDescription) : undefined}
              control={
                <Switch
                  aria-label={m(label)}
                  checked={passToken[key]}
                  disabled={disabled}
                  onCheckedChange={(value) => patch({ [key]: value })}
                />
              }
            />
          ))}
        </>
      ) : null}
    </>
  );
}
