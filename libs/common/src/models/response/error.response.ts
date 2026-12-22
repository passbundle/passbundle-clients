// FIXME: Update this file to be type safe and remove this and next line
// @ts-strict-ignore
import { BaseResponse } from "./base.response";

export class ErrorResponse extends BaseResponse {
  message: string;
  validationErrors: { [key: string]: string[] };
  statusCode: number;
  /**
   * Keykeeper: why the server turned down a new account at the first sign-up
   * step, when it says: "closed" (it isn't taking new accounts) or "address"
   * (not for that email address). Not set by a server that doesn't say.
   */
  keykeeperNewAccounts?: "closed" | "address";
  /**
   * Keykeeper: a step of an account recovery on the token endpoint, as the
   * server sent its `KeykeeperRecovery` (DESIGN.md, "The recovery code
   * (D47.1)"). A login strategy reads it: the step is not a failure.
   */
  keykeeperRecovery?: unknown;

  constructor(response: any, status: number, identityResponse?: boolean) {
    super(response);
    let errorModel = null;
    if (response != null) {
      const responseErrorModel = this.getResponseProperty("ErrorModel");
      if (responseErrorModel && identityResponse) {
        errorModel = responseErrorModel;
      } else {
        errorModel = response;
      }
    }

    if (status === 429) {
      // Keykeeper: the server's own sentence where it gave one ("Too many
      // wrong second steps. Try again tomorrow."), upstream's otherwise.
      const said = errorModel ? this.getResponseProperty("Message", errorModel) : null;
      this.message =
        typeof said === "string" && said.trim() !== ""
          ? said
          : "Rate limit exceeded. Try again later.";
    } else if (errorModel) {
      this.message = this.getResponseProperty("Message", errorModel);
      this.validationErrors = this.getResponseProperty("ValidationErrors", errorModel);
    }
    // Keykeeper: an answer whose sentence is only in `error_description`.
    if (!this.message) {
      const description = this.getResponseProperty("error_description");
      if (typeof description === "string" && description.trim() !== "") {
        this.message = description;
      }
    }
    this.statusCode = status;
    // Keykeeper: a step of an account recovery, for the login strategy to read.
    const recovery = this.getResponseProperty("KeykeeperRecovery");
    if (recovery != null) {
      this.keykeeperRecovery = recovery;
    }
    // Keykeeper: the reason a new account was turned down, when the server gives one.
    const newAccounts = this.getResponseProperty("keykeeperNewAccounts");
    if (newAccounts === "closed" || newAccounts === "address") {
      this.keykeeperNewAccounts = newAccounts;
    }
  }

  getSingleMessage(): string {
    if (this.validationErrors == null) {
      return this.message;
    }
    for (const key in this.validationErrors) {
      // eslint-disable-next-line
      if (!this.validationErrors.hasOwnProperty(key)) {
        continue;
      }
      if (this.validationErrors[key].length) {
        return this.validationErrors[key][0];
      }
    }
    return this.message;
  }

  getAllMessages(): string[] {
    const messages: string[] = [];
    if (this.validationErrors == null) {
      return messages;
    }
    for (const key in this.validationErrors) {
      // eslint-disable-next-line
      if (!this.validationErrors.hasOwnProperty(key)) {
        continue;
      }
      this.validationErrors[key].forEach((item: string) => {
        let prefix = "";
        if (key.indexOf("[") > -1 && key.indexOf("]") > -1) {
          const lastSep = key.lastIndexOf(".");
          prefix = key.substr(0, lastSep > -1 ? lastSep : key.length) + ": ";
        }
        messages.push(prefix + item);
      });
    }
    return messages;
  }
}
