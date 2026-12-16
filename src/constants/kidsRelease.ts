import artifact from './kidsArtifact.json';
import { checkedRelease, provisioningQr } from './kidsArtifact';

export const kidsRelease = checkedRelease(artifact);
export function managedProvisioningQr(code: string) {
  return provisioningQr(artifact, code);
}
