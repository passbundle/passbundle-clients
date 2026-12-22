// Keykeeper: the save prompt's offer to save in the person's other account
// (DESIGN.md, "Work and personal", "Nudges both ways"): a line under the
// prompt's question with the other account's email, and two buttons. Never in
// place of the prompt's own Save.

import { css } from "@emotion/css";
import { html } from "lit";

import { Theme } from "@bitwarden/common/platform/enums";

import { ActionButton } from "../buttons/action-button";
import { spacing, themes, typography } from "../constants/styles";

export type KeykeeperNudgeRowProps = {
  message: string;
  email: string;
  saveText: string;
  noText: string;
  isLoading?: boolean;
  theme: Theme;
  handleSave: (e: Event) => void;
  handleNo: (e: Event) => void;
};

export function KeykeeperNudgeRow({
  message,
  email,
  saveText,
  noText,
  isLoading = false,
  theme,
  handleSave,
  handleNo,
}: KeykeeperNudgeRowProps) {
  return html`
    <div class=${nudgeStyles(theme)} data-testid="keykeeper-nudge">
      <p class=${messageStyles(theme)}>${message}</p>
      <p class=${emailStyles(theme)}>${email}</p>
      <div class=${buttonsStyles}>
        ${ActionButton({
          buttonText: saveText,
          dataTestId: "keykeeper-nudge-save",
          fullWidth: false,
          handleClick: handleSave,
          isLoading,
          theme,
        })}
        ${ActionButton({
          buttonText: noText,
          dataTestId: "keykeeper-nudge-no",
          disabled: isLoading,
          fullWidth: false,
          handleClick: handleNo,
          theme,
        })}
      </div>
    </div>
  `;
}

const nudgeStyles = (theme: Theme) => css`
  margin: ${spacing["3"]} ${spacing["3"]} 0;
  padding: ${spacing["3"]};
  border: 1px solid ${themes[theme].secondary["300"]};
  border-radius: ${spacing["2"]};
  background-color: ${themes[theme].background.DEFAULT};
`;

const messageStyles = (theme: Theme) => css`
  ${typography.body2}
  margin: 0;
  color: ${themes[theme].text.main};
  font-weight: 600;
`;

const emailStyles = (theme: Theme) => css`
  ${typography.helperMedium}
  margin: ${spacing["1"]} 0 ${spacing["2"]};
  color: ${themes[theme].text.muted};
`;

const buttonsStyles = css`
  display: flex;
  gap: ${spacing["2"]};
`;
