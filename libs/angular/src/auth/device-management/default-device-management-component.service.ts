import { DeviceManagementComponentServiceAbstraction } from "./device-management-component.service.abstraction";

/**
 * Default implementation of the device management component service
 */
export class DefaultDeviceManagementComponentService implements DeviceManagementComponentServiceAbstraction {
  /**
   * Show header information in web client
   */
  showHeaderInformation(): boolean {
    return true;
  }

  /**
   * Keykeeper: "Sign out" for each device signed in now, in the web client
   */
  showSignOut(): boolean {
    return true;
  }
}
