// The unit tests at normal CPU priority, even when the run was started lower (e2e/priority.ts says why): the workers of
// Vitest start after this and inherit it. A worker that gets no CPU ran into the time limit of whatever test it held.

import { normalPriority } from '../e2e/priority.ts';

export default function setup(): void {
  normalPriority();
}
