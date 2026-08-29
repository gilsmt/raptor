import { Suspense } from "react";
import { Scene } from "@/components/scene";

export default function RocketPage() {
    return (
        <main className="fixed inset-0 z-10 bg-neutral-950">
            <Suspense>
                <Scene />
            </Suspense>
        </main>
    );
}
