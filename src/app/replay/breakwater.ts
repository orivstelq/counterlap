import sessionUrl from '../../../data/synthetic/breakwater-race.json?url';
import { prepareReplay } from './session.ts';

let request: ReturnType<typeof prepareReplay> | undefined;

export function loadBreakwater() {
  return request ??= prepareReplay(async () => {
    const response = await fetch(sessionUrl);
    if (!response.ok) throw new Error('The session asset returned HTTP ' + response.status + '.');
    const input: unknown = await response.json();
    return input;
  }).then((result) => {
    if (!result.ok) request = undefined;
    return result;
  });
}
