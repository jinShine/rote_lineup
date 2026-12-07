import { Button } from "@/components/ui/Button";

// Task 5에서 랜딩으로 교체될 임시 페이지
export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 px-[18px]">
      <h1 className="text-[44px] font-black tracking-tighter text-lime">로테</h1>
      <div className="w-full max-w-[430px]">
        <Button variant="primary">시작하기</Button>
      </div>
    </main>
  );
}
