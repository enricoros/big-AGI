import { getImageInformationFromBase64 } from '~/common/util/blobUtils';


/**
 * Type and size of an image a vendor returned, read from its bytes: vendors mislabel or omit them. When the bytes do
 * not say (a format other than PNG and JPEG, e.g. WebP): what the vendor declared, and no size.
 */
export function imageGenerateImageInfo(base64Data: string, declaredMimeType: string, debugCaller: string): { mimeType: string, width: number, height: number } {
  try {
    return getImageInformationFromBase64(base64Data, debugCaller);
  } catch (error) {
    console.warn(`${debugCaller}: could not sniff image (${declaredMimeType})`, error);
    return { mimeType: declaredMimeType, width: 0, height: 0 };
  }
}
