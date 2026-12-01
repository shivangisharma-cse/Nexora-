import { createFileRoute } from "@tanstack/react-router";
import { NexoraApp } from "@/components/nexora-app";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Nexora | Student task planner" },
      { name: "description", content: "Organize private study PDFs, get AI study notes, and keep coursework deadlines under control with Nexora." },
      { property: "og:title", content: "Nexora | Student task planner" },
      { property: "og:description", content: "Private PDF study tools, smarter deadline planning, and focused coursework management for students." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: NexoraApp,
});
