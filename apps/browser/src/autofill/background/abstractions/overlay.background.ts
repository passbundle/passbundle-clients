import { CipherType } from "@bitwarden/common/vault/enums";
import { CipherRepromptType } from "@bitwarden/common/vault/enums/cipher-reprompt-type";
import { CipherIconDetails } from "@bitwarden/common/vault/icon/build-cipher-icon";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";

import { InlineMenuFillType } from "../../enums/autofill-overlay.enum";
import AutofillField from "../../models/autofill-field";
import AutofillPageDetails from "../../models/autofill-page-details";
import { PageDetail } from "../../services/abstractions/autofill.service";

export type TabId = NonNullable<chrome.tabs.Tab["id"]>;

export type FrameId = NonNullable<chrome.runtime.MessageSender["frameId"]>;

type PageDetailsByFrame = Map<FrameId, PageDetail>;

export type PageDetailsForTab = Record<TabId, PageDetailsByFrame>;

export type SubFrameOffsetData = {
  top: number;
  left: number;
  url?: string;
  frameId?: number;
  parentFrameIds?: number[];
  isCrossOriginSubframe?: boolean;
  isMainFrame?: boolean;
  hasParentFrame?: boolean;
} | null;

type SubFrameOffsetsByFrame = Map<FrameId, SubFrameOffsetData>;

export type SubFrameOffsetsForTab = Record<TabId, SubFrameOffsetsByFrame>;

export type UpdateOverlayCiphersParams = {
  updateAllCipherTypes: boolean;
  refocusField: boolean;
};

export type FocusedFieldData = {
  focusedFieldStyles: Partial<CSSStyleDeclaration>;
  focusedFieldRects: Partial<DOMRect>;
  inlineMenuFillType?: InlineMenuFillType;
  tabId?: number;
  frameId?: number;
  accountCreationFieldType?: string;
  showPasskeys?: boolean;
  focusedFieldForm?: string;
  focusedFieldOpid?: string;
};

export type InlineMenuElementPosition = {
  top: number;
  left: number;
  width: number;
  height: number;
};

export type FieldRect = {
  bottom: number;
  height: number;
  left: number;
  right: number;
  top: number;
  width: number;
  x: number;
  y: number;
};

export type InlineMenuPosition = {
  button?: InlineMenuElementPosition | null;
  list?: InlineMenuElementPosition | null;
};

export const PasswordGenerateRequestSource = Object.freeze({
  Clipboard: "clipboard",
  InlineMenu: "inline-menu",
  InlineMenuInit: "inline-menu/init",
} as const);
export type PasswordGenerateRequestSource =
  (typeof PasswordGenerateRequestSource)[keyof typeof PasswordGenerateRequestSource];

export type NewLoginCipherData = {
  uri?: string;
  hostname: string;
  username: string;
  password: string;
};

export type NewCardCipherData = {
  cardholderName: string;
  number: string;
  expirationMonth: string;
  expirationYear: string;
  expirationDate?: string;
  cvv: string;
};

export type NewIdentityCipherData = {
  title: string;
  firstName: string;
  middleName: string;
  lastName: string;
  fullName: string;
  address1: string;
  address2: string;
  address3: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  company: string;
  phone: string;
  email: string;
  username: string;
};

export type OverlayAddNewItemMessage = {
  addNewCipherType?: CipherType;
  login?: NewLoginCipherData;
  card?: NewCardCipherData;
  identity?: NewIdentityCipherData;
};

export type CurrentAddNewItemData = OverlayAddNewItemMessage & {
  sender: chrome.runtime.MessageSender;
};

export type CloseInlineMenuMessage = {
  forceCloseInlineMenu?: boolean;
  overlayElement?: string;
};

export type ToggleInlineMenuHiddenMessage = {
  isInlineMenuHidden?: boolean;
  setTransparentInlineMenu?: boolean;
};

export type UpdateInlineMenuVisibilityMessage = {
  overlayElement?: string;
  isVisible?: boolean;
  forceUpdate?: boolean;
};

export type OverlayBackgroundExtensionMessage = {
  command: string;
  portKey?: string;
  tab?: chrome.tabs.Tab;
  sender?: string;
  details?: AutofillPageDetails;
  isFieldCurrentlyFocused?: boolean;
  isFieldCurrentlyFilling?: boolean;
  subFrameData?: SubFrameOffsetData;
  focusedFieldData?: FocusedFieldData;
  allFieldsRect?: AutofillField[];
  isOpeningFullInlineMenu?: boolean;
  styles?: Partial<CSSStyleDeclaration>;
  iframeSrc?: string;
  iframeTargetedFields?: { selector: string; fieldType: string; formCategory?: string }[];
  // Keykeeper: a sub-frame positioning the background asked for by window message
  // (overlay.background.ts, keykeeperAskSubFrameByWindowMessage).
  keykeeperToken?: string;
  // Keykeeper: where, in a frame's own view, the frame below it sits (that positioning).
  top?: number;
  left?: number;
} & OverlayAddNewItemMessage &
  CloseInlineMenuMessage &
  ToggleInlineMenuHiddenMessage &
  UpdateInlineMenuVisibilityMessage;

export type OverlayPortCommand =
  | "fillCipher"
  | "addNewVaultItem"
  | "viewCipher"
  | "redirectFocus"
  | "updateHeight"
  | "buttonClicked"
  | "blurred"
  | "updateColorScheme"
  | "unlockVault"
  | "refreshGeneratedPassword"
  | "fillGeneratedPassword"
  | "keykeeperFillFieldWith";

export type OverlayPortMessage = {
  command: OverlayPortCommand;
  direction?: "up" | "down" | "left" | "right";
  inlineMenuCipherId?: string;
  addNewCipherType?: CipherType;
  usePasskey?: boolean;
  height?: number;
  backgroundColorScheme?: "light" | "dark";
  viewsCipherData?: InlineMenuCipherData;
  loginUrl?: string;
  fillGeneratedPassword?: boolean;
  /** Keykeeper: the fill picker's choice for the focused field (keykeeper/fill-field-menu.ts). */
  choiceKey?: string;
  /** Keykeeper: the choice is the login's one-tap suggestion for the focused field. */
  keykeeperSuggestion?: boolean;
};

export type InlineMenuCipherData = {
  id: string;
  name: string;
  type: CipherType;
  reprompt: CipherRepromptType;
  favorite: boolean;
  icon: CipherIconDetails;
  accountCreationFieldType?: string;
  login?: {
    totp?: string;
    totpField?: boolean;
    totpCodeTimeInterval?: number;
    username?: string;
    passkey: {
      rpName: string;
      userName: string;
    } | null;
  };
  card?: string;
  identity?: {
    fullName: string;
    username?: string;
  };
  /**
   * Keykeeper: what the login can fill into the focused field, for the
   * inline menu's "Fill this field with" (keykeeper/fill-field-menu.ts).
   * Names only, never values.
   */
  keykeeperFillChoices?: { key: string; title: string }[];
  /**
   * Keykeeper: for a login, the one-tap suggestion for the focused field: a
   * custom field whose name matches the field's label ("Fill Customer ID
   * here?"), as one of `keykeeperFillChoices`' keys (keykeeper/label-match.ts).
   */
  keykeeperSuggestion?: { key: string; title: string };
};

export type BuildCipherDataParams = {
  inlineMenuCipherId: string;
  cipher: CipherView;
  iconsServerUrl: string | null;
  showFavicons?: boolean;
  showInlineMenuAccountCreation?: boolean;
  hasPasskey?: boolean;
  identityData?: { fullName: string; username?: string };
};

export type BackgroundMessageParam = {
  message: OverlayBackgroundExtensionMessage;
};

export type BackgroundSenderParam = {
  sender: chrome.runtime.MessageSender & {
    tab: NonNullable<chrome.runtime.MessageSender["tab"]>;
    frameId: FrameId;
  };
};

export type BackgroundOnMessageHandlerParams = BackgroundMessageParam & BackgroundSenderParam;

export type OverlayBackgroundExtensionMessageHandlers = {
  [key: string]: CallableFunction;
  autofillOverlayElementClosed: ({ message, sender }: BackgroundOnMessageHandlerParams) => void;
  autofillOverlayAddNewVaultItem: ({ message, sender }: BackgroundOnMessageHandlerParams) => void;
  triggerAutofillOverlayReposition: ({ sender }: BackgroundSenderParam) => void;
  checkIsInlineMenuCiphersPopulated: ({ sender }: BackgroundSenderParam) => void;
  updateFocusedFieldData: ({ message, sender }: BackgroundOnMessageHandlerParams) => void;
  updateIsFieldCurrentlyFocused: ({ message, sender }: BackgroundOnMessageHandlerParams) => void;
  checkIsFieldCurrentlyFocused: () => boolean;
  // Keykeeper: with the tab that says it.
  updateIsFieldCurrentlyFilling: ({ message, sender }: BackgroundOnMessageHandlerParams) => void;
  checkIsFieldCurrentlyFilling: () => boolean;
  getAutofillInlineMenuVisibility: () => void;
  openAutofillInlineMenu: ({ message, sender }: BackgroundOnMessageHandlerParams) => Promise<void>;
  getInlineMenuCardsVisibility: () => void;
  getInlineMenuIdentitiesVisibility: () => void;
  getInlineMenuSshKeysVisibility: () => void;
  closeAutofillInlineMenu: ({ message, sender }: BackgroundOnMessageHandlerParams) => void;
  checkAutofillInlineMenuFocused: ({ sender }: BackgroundSenderParam) => void;
  focusAutofillInlineMenuList: () => void;
  getAutofillInlineMenuPosition: () => InlineMenuPosition;
  updateAutofillInlineMenuElementIsVisibleStatus: ({
    message,
    sender,
  }: BackgroundOnMessageHandlerParams) => void;
  checkIsAutofillInlineMenuButtonVisible: () => void;
  checkIsAutofillInlineMenuListVisible: () => void;
  getCurrentTabFrameId: ({ sender }: BackgroundSenderParam) => number | undefined;
  // Keykeeper: whether a frame passing a sub-frame positioning on may, and where to.
  keykeeperSubFramePositioning: ({ message, sender }: BackgroundOnMessageHandlerParams) => Promise<{
    frameId: number;
    parentOrigin: string | null;
  } | null>;
  updateSubFrameData: ({ message, sender }: BackgroundOnMessageHandlerParams) => void;
  triggerSubFrameFocusInRebuild: ({ sender }: BackgroundSenderParam) => void;
  destroyAutofillInlineMenuListeners: ({
    message,
    sender,
  }: BackgroundOnMessageHandlerParams) => void;
  collectPageDetailsResponse: ({ message, sender }: BackgroundOnMessageHandlerParams) => void;
  doFullSync: () => void;
  addedCipher: () => void;
  addEditCipherSubmitted: () => void;
  editedCipher: () => void;
  deletedCipher: () => void;
  bgSaveCipher: () => void;
  updateOverlayCiphers: () => void;
  fido2AbortRequest: ({ sender }: BackgroundSenderParam) => void;
  routeTargetedFieldsToFrame: ({ message, sender }: BackgroundOnMessageHandlerParams) => void;
};

export type PortMessageParam = {
  message: OverlayPortMessage;
};

export type PortConnectionParam = {
  port: chrome.runtime.Port & {
    sender: NonNullable<chrome.runtime.Port["sender"]>;
  };
};

export type PortOnMessageHandlerParams = PortMessageParam & PortConnectionParam;

export type InlineMenuButtonPortMessageHandlers = {
  [key: string]: CallableFunction;
  triggerDelayedAutofillInlineMenuClosure: () => void;
  autofillInlineMenuButtonClicked: ({ port }: PortConnectionParam) => void;
  autofillInlineMenuBlurred: () => void;
  redirectAutofillInlineMenuFocusOut: ({ message, port }: PortOnMessageHandlerParams) => void;
  updateAutofillInlineMenuColorScheme: () => void;
};

export type InlineMenuListPortMessageHandlers = {
  [key: string]: CallableFunction;
  checkAutofillInlineMenuButtonFocused: ({ port }: PortConnectionParam) => void;
  autofillInlineMenuBlurred: ({ port }: PortConnectionParam) => void;
  unlockVault: ({ port }: PortConnectionParam) => void;
  fillAutofillInlineMenuCipher: ({ message, port }: PortOnMessageHandlerParams) => void;
  addNewVaultItem: ({ message, port }: PortOnMessageHandlerParams) => void;
  viewSelectedCipher: ({ message, port }: PortOnMessageHandlerParams) => void;
  redirectAutofillInlineMenuFocusOut: ({ message, port }: PortOnMessageHandlerParams) => void;
  updateAutofillInlineMenuListHeight: ({ message, port }: PortOnMessageHandlerParams) => void;
  refreshGeneratedPassword: () => Promise<void>;
  fillGeneratedPassword: ({ port }: PortConnectionParam) => Promise<void>;
  refreshOverlayCiphers: () => Promise<void>;
  keykeeperFillFieldWith: ({ message, port }: PortOnMessageHandlerParams) => void;
};

export interface OverlayBackground {
  init(): Promise<void>;
  removePageDetails(tabId: number): void;
  updateOverlayCiphers(updateAllCipherTypes?: boolean): Promise<void>;
}
