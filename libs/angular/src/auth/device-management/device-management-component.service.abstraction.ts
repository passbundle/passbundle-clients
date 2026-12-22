/**
 * Service abstraction for device management component
 * Used to determine client-specific behavior
 */
export abstract class DeviceManagementComponentServiceAbstraction {
  /**
   * Whether to show header information (title, description, etc.) in the device management component
   * @returns true if header information should be shown, false otherwise
   */
  abstract showHeaderInformation(): boolean;

  /**
   * Keykeeper: whether each device signed in now has "Sign out" (the web vault's Devices page)
   * @returns true if devices can be signed out from here, false otherwise
   */
  abstract showSignOut(): boolean;
}
