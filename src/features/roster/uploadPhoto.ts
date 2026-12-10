import { createBrowserSupabase } from "@/lib/supabase/browser";
import { setPhotoPath } from "./actions";

export const PHOTO_MAX_SIDE = 512;

// 긴 변이 max 이하가 되도록 비율을 유지해 줄인 크기(확대하지 않는다)
export function fitSize(width: number, height: number, max = PHOTO_MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export type DecodedImage = { source: CanvasImageSource; width: number; height: number; release: () => void };

// <img>로 디코드한다(createImageBitmap이 없거나 실패한 브라우저용). 실패해도 object URL은 반드시 해제한다
function decodeWithImageElement(file: Blob): Promise<DecodedImage> {
  const url = URL.createObjectURL(file);
  const release = () => URL.revokeObjectURL(url);
  return new Promise<DecodedImage>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ source: img, width: img.naturalWidth, height: img.naturalHeight, release });
    img.onerror = () => {
      release();
      reject(new Error("decode_failed"));
    };
    img.src = url;
  });
}

// 사진을 디코드한다: createImageBitmap(EXIF 회전 적용) → 실패하면 HTMLImageElement
export async function decodeImage(file: Blob): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    } catch {
      // 폴백으로 진행
    }
  }
  return decodeWithImageElement(file);
}

// 브라우저 canvas로 긴 변 512px JPEG로 줄인다
export async function resizeToJpeg(file: Blob, max = PHOTO_MAX_SIDE): Promise<Blob> {
  const image = await decodeImage(file);
  try {
    // 크기 0으로 디코드되면(깨진 파일) 1x1 빈 사진을 만들지 않고 실패로 돌린다
    if (!(image.width > 0) || !(image.height > 0)) throw new Error("decode_failed");
    const { width, height } = fitSize(image.width, image.height, max);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas_unavailable");
    ctx.drawImage(image.source, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob) throw new Error("encode_failed");
    return blob;
  } finally {
    image.release();
  }
}

// 줄인 사진을 private 버킷에 올리고 photo_path를 갱신한다
export async function uploadPhoto(playerId: string, file: File): Promise<Blob> {
  const supabase = createBrowserSupabase();
  const { data: player, error } = await supabase.from("players").select("team_id").eq("id", playerId).single();
  if (error || !player) throw new Error("forbidden");
  const jpeg = await resizeToJpeg(file);
  const { error: uploadError } = await supabase.storage
    .from("player-photos")
    .upload(`${player.team_id}/${playerId}.jpg`, jpeg, { upsert: true, contentType: "image/jpeg" });
  if (uploadError) throw new Error("upload_failed");
  const saved = await setPhotoPath(playerId);
  if (!saved.ok) throw new Error(saved.reason);
  // 화면 미리보기에 줄인 사진을 쓸 수 있도록 돌려준다
  return jpeg;
}
