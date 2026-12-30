/** Minimal identity passed into services (kept free of Next.js imports so services are unit-testable). */
export interface ActorRef {
  id: string;
  role: string;
}
