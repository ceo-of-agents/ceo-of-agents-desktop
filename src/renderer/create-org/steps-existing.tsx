// The first screens of the create flow: "Start fresh" or "I already have a system", and the intro with the notes folder picker.
import { t } from "../../shared/strings";
import { api } from "../api";
import { isMac } from "../platform";
import {
  Button,
  WizardBody,
  WizardFolder,
  WizardHelp,
  WizardSubhead,
} from "@ceo-of-agents/design-system";
import { helpKey, questionKey } from "../create-org-logic";
import { ChoiceField } from "./fields";
import type { StepProps } from "./types";

/** First screen after the requirements: neither choice is preselected. */
export function StartStep({ draft, errors, update }: StepProps) {
  return (
    <ChoiceField
      k="setup.start"
      errors={errors}
      columns={2}
      value={draft.existing}
      options={(["fresh", "existing"] as const).map((m) => ({
        value: m,
        label: t(`createOrg.o.start.${m}`),
        meaning: t(`createOrg.o.start.${m}.m`),
      }))}
      onChange={(v) =>
        update((d) => {
          d.existing = v as "fresh" | "existing";
          // Starting fresh forgets a notes folder picked before.
          if (v === "fresh") d.notes = { mode: null, path: "" };
        })
      }
    />
  );
}

/** What went wrong with the folder access in the app, shown with "Try again" and "Skip". */
export type NotesProblem = "cancelled" | "unreadable";

interface ExistingProps {
  mode: "picked" | "none" | null;
  path: string;
  problem: NotesProblem | null;
  errors: Record<string, string>;
  onChoose(): void;
  onNone(): void;
}

/** The intro (what is read, why, what is never read), the note before the macOS prompt, and the notes folder choice. */
export function ExistingStep({
  mode,
  path,
  problem,
  errors,
  onChoose,
  onNone,
}: ExistingProps) {
  const picked = mode === "picked" && path !== "" && !problem;
  const none = mode === "none" && !problem;
  return (
    <>
      <WizardBody paragraphs={[t("createOrg.existing.intro")]} />
      <WizardBody>
        <WizardSubhead id="co-existing-reads">
          {t("createOrg.existing.reads.title")}
        </WizardSubhead>
        <ul aria-labelledby="co-existing-reads">
          {[1, 2, 3].map((n) => (
            <li key={n}>{t(`createOrg.existing.reads.${n}`)}</li>
          ))}
        </ul>
      </WizardBody>
      <WizardHelp>{t("createOrg.existing.why")}</WizardHelp>
      <WizardHelp>{t("createOrg.existing.never")}</WizardHelp>
      <WizardHelp>{t("createOrg.existing.chatAsks")}</WizardHelp>
      <WizardHelp>{t("createOrg.existing.protect")}</WizardHelp>
      <WizardBody>
        <WizardSubhead id="co-existing-access">
          {t("createOrg.existing.access.title")}
        </WizardSubhead>
        <WizardHelp>{t("createOrg.existing.access")}</WizardHelp>
        <WizardHelp>{t("createOrg.existing.local")}</WizardHelp>
      </WizardBody>
      <div
        id="co-notes"
        data-invalid={errors["existing.notes"] ? "true" : undefined}
      >
        <WizardBody>
          <WizardSubhead>{t(questionKey("existing.notes"))}</WizardSubhead>
          <WizardFolder
            text={
              none
                ? t("createOrg.existing.noneChosen")
                : t(helpKey("existing.notes"))
            }
            chooseLabel={t("createOrg.existing.choose")}
            changeLabel={t("createOrg.existing.change")}
            onChoose={onChoose}
            path={picked ? path : undefined}
            error={
              problem
                ? t(`createOrg.existing.${problem}`)
                : errors["existing.notes"]
                  ? t(errors["existing.notes"])
                  : undefined
            }
          />
        </WizardBody>
      </div>
      {none && (
        <div>
          <Button variant="quiet" onClick={onChoose}>
            {t("createOrg.existing.useFolder")}
          </Button>
        </div>
      )}
      {!picked && !none && !problem && (
        <div>
          <Button variant="quiet" onClick={onNone}>
            {t("createOrg.existing.none")}
          </Button>
        </div>
      )}
      {problem && (
        <div className="co-row">
          <Button size="sm" onClick={onChoose}>
            {t("createOrg.existing.tryAgain")}
          </Button>
          <Button size="sm" onClick={onNone}>
            {t("createOrg.existing.skip")}
          </Button>
          {problem === "unreadable" && isMac() && (
            <Button
              size="sm"
              onClick={() => void api().openPrereqHelp("filesAndFolders")}
            >
              {t("createOrg.existing.openPrivacy")}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
