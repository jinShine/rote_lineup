import { createBrowserSupabase } from "@/lib/supabase/browser";
import { setPhotoPath } from "./actions";

export const PHOTO_MAX_SIDE = 512;

// 긴 변이 max 이하가 되도록 비율을 유지해 줄인 크기(확대하지 않는다)
export function fitSize(width: number, height: number, max = PHOTO_MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// 브라우저 canvas로 긴 변 512px JPEG로 줄인다
export async function resizeToJpeg(file: Blob, max = PHOTO_MAX_SIDE): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const { width, height } = fitSize(bitmap.width, bitmap.height, max);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas_unavailable");
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new Error("encode_failed");
  return blob;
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
