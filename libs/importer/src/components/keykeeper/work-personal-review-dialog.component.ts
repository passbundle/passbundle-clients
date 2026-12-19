import { ChangeDetectionStrategy, Component, inject } from "@angular/core";
import { FormArray, FormControl, ReactiveFormsModule } from "@angular/forms";
import { lastValueFrom } from "rxjs";

import {
  ButtonModule,
  DIALOG_DATA,
  DialogModule,
  DialogRef,
  DialogService,
  FormFieldModule,
  SelectModule,
  TypographyModule,
} from "@bitwarden/components";

import { Destination, REVIEW_INTRO, REVIEW_TITLE, ReviewRow } from "./work-personal-import";

export type WorkPersonalReviewData = {
  rows: ReviewRow[];
  /** Whether there's a personal account signed in and unlocked here to put them in. */
  personalOffered: boolean;
};

/**
 * Keykeeper: an import into a work account asks about the logins it couldn't
 * sort before anything is saved: each row pre-sorted (Work where its signals
 * disagree, Skip where there were none), with Work, Personal, and Skip, and
 * one button to accept (DESIGN.md, "Work and personal", "Imports sort before
 * saving"). Personal is offered only with a personal account to put them in.
 */
@Component({
  selector: "tools-keykeeper-work-personal-review-dialog",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonModule,
    DialogModule,
    FormFieldModule,
    ReactiveFormsModule,
    SelectModule,
    TypographyModule,
  ],
  template: `
    <bit-dialog dialogSize="large">
      <span bitDialogTitle>{{ title }}</span>
      <div bitDialogContent>
        <p bitTypography="body1" data-testid="work-personal-review-intro">{{ intro }}</p>
        @for (row of data.rows; track row.index; let i = $index) {
          <div
            class="tw-grid tw-grid-cols-2 tw-items-center tw-gap-x-4 tw-border-0 tw-border-b tw-border-solid tw-border-border-base tw-py-2"
            data-testid="work-personal-review-row"
          >
            <div class="tw-min-w-0">
              <div class="tw-truncate tw-font-medium" [title]="row.site">{{ row.site }}</div>
              <div bitTypography="helper" class="tw-truncate tw-text-muted">
                {{ row.username || "No username" }}
              </div>
            </div>
            <bit-form-field disableMargin>
              <bit-label class="tw-sr-only">Where {{ row.site }} goes</bit-label>
              <bit-select [formControl]="choices.at(i)">
                <bit-option value="work" label="Work" icon="bwi-business" />
                @if (data.personalOffered) {
                  <bit-option value="personal" label="Personal" icon="bwi-user" />
                }
                <bit-option value="skip" label="Skip" icon="bwi-minus-circle" />
              </bit-select>
            </bit-form-field>
          </div>
        }
      </div>
      <ng-container bitDialogFooter>
        <button
          bitButton
          buttonType="primary"
          type="button"
          data-testid="work-personal-review-import"
          (click)="accept()"
        >
          Import
        </button>
        <button bitButton buttonType="secondary" type="button" bitDialogClose>Cancel</button>
      </ng-container>
    </bit-dialog>
  `,
})
export class KeykeeperWorkPersonalReviewDialogComponent {
  protected readonly data = inject<WorkPersonalReviewData>(DIALOG_DATA);
  private readonly dialogRef = inject<DialogRef<Destination[]>>(DialogRef);

  protected readonly title = REVIEW_TITLE;
  protected readonly intro = REVIEW_INTRO;

  /** One for each row, in order, starting where the review pre-sorts it. */
  protected readonly choices = new FormArray(
    this.data.rows.map(
      (row) =>
        new FormControl<Destination>(
          row.start === "personal" && !this.data.personalOffered ? "skip" : row.start,
          { nonNullable: true },
        ),
    ),
  );

  protected accept() {
    void this.dialogRef.close(this.choices.getRawValue());
  }

  static open(dialogService: DialogService, data: WorkPersonalReviewData) {
    return dialogService.open<Destination[], WorkPersonalReviewData>(
      KeykeeperWorkPersonalReviewDialogComponent,
      { data },
    );
  }
}

/** Asks about the unsure rows; null when the person closed it (nothing is imported). */
export async function reviewUnsure(
  dialogService: DialogService,
  data: WorkPersonalReviewData,
): Promise<Destination[] | null> {
  if (data.rows.length === 0) {
    return [];
  }
  const choices = await lastValueFrom(
    KeykeeperWorkPersonalReviewDialogComponent.open(dialogService, data).closed,
  );
  return choices ?? null;
}
