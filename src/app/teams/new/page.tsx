import { Header } from "@/components/ui/Header";
import { CreateTeamForm } from "@/features/teams/CreateTeamForm";

export default function NewTeamPage() {
  return (
    <main className="mx-auto flex w-full max-w-[430px] flex-1 flex-col">
      <Header title="모임 만들기" backHref="/" />
      <CreateTeamForm />
    </main>
  );
}
