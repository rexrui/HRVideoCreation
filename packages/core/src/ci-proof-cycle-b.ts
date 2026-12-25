import { a } from './ci-proof-cycle-a';

export function b(): number {
  return a();
}
