export type Coordinates = { x: number; y: number; z: number };
export const GAME_QUICKCHATS = {
  join: 'NEED_Wood',
  leave: 'HAVE_Scrap',
  confirm: 'RESPONSES_Yes',
  cancel: 'RESPONSES_No',
} as const;

export function parseCoordinates(text: string): Coordinates {
  const nums = text.match(/[-+]?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  if (nums.length !== 3 || nums.some((n) => !Number.isFinite(n))) {
    throw new Error('Invalid coordinates: expected x,y,z');
  }
  return { x: nums[0], y: nums[1], z: nums[2] };
}

export function canonicalCoordinates(c: Coordinates): string {
  return `${c.x},${c.y},${c.z}`;
}

type Start = { kind: 'start'; players: string[]; teams: { red: string[]; blue: string[] } };

export class GameRuntime {
  private state: 'idle' | 'lobby' | 'running' | 'stopped' = 'idle';
  private pending = new Set<string>();
  private players: string[] = [];
  private scores = new Map<string, number>();
  private teams = { red: [] as string[], blue: [] as string[] };

  constructor(readonly config: { id: number; mode: 'FFA' | 'TDM'; scoreLimit: number }) {}

  openLobby() {
    this.state = 'lobby';
    return { kind: 'lobby' as const };
  }

  joinPlayer(player: string, allowWhileRunning = false) {
    if (this.state !== 'lobby' && !(allowWhileRunning && this.state === 'running')) {
      return { kind: 'invalid' as const, state: this.state };
    }
    this.pending.delete(player);
    if (this.players.includes(player)) {
      return { kind: 'already_joined' as const, count: this.players.length, running: this.state === 'running' };
    }
    this.players.push(player);
    if (this.state === 'running' && this.config.mode === 'TDM') {
      const team = this.teams.red.length <= this.teams.blue.length ? 'red' : 'blue';
      this.teams[team].push(player);
    }
    return { kind: 'joined' as const, count: this.players.length, running: this.state === 'running' };
  }

  leavePlayer(player: string) {
    this.pending.delete(player);
    const existed = this.players.includes(player);
    this.players = this.players.filter((p) => p !== player);
    this.teams.red = this.teams.red.filter((p) => p !== player);
    this.teams.blue = this.teams.blue.filter((p) => p !== player);
    return existed
      ? { kind: 'left' as const, count: this.players.length }
      : { kind: 'not_joined' as const, count: this.players.length };
  }

  // Legacy quickchat route retained only for backwards compatibility. Forum
  // buttons call joinPlayer/leavePlayer directly and never create pending joins.
  quickChat(message: string, player: string) {
    if (this.state !== 'lobby') return { kind: 'ignored' as const };
    if (message === GAME_QUICKCHATS.join) {
      this.pending.add(player);
      return { kind: 'pending_join' as const };
    }
    if (message === GAME_QUICKCHATS.confirm && this.pending.delete(player)) {
      return this.joinPlayer(player);
    }
    if (message === GAME_QUICKCHATS.cancel) {
      this.pending.delete(player);
      return { kind: 'cancelled' as const };
    }
    if (message === GAME_QUICKCHATS.leave) return this.leavePlayer(player);
    return { kind: 'ignored' as const };
  }

  start(): Start | { kind: 'invalid' } {
    if (this.state !== 'lobby' || this.players.length === 0) return { kind: 'invalid' };
    this.state = 'running';
    if (this.config.mode === 'TDM') {
      this.teams = { red: [], blue: [] };
      this.players.forEach((player, index) => this.teams[index % 2 === 0 ? 'red' : 'blue'].push(player));
    }
    return {
      kind: 'start',
      players: [...this.players],
      teams: { red: [...this.teams.red], blue: [...this.teams.blue] },
    };
  }

  kill(killer: string, victim: string, cause: string) {
    if (
      this.state !== 'running' ||
      cause !== 'Player' ||
      killer === victim ||
      !this.players.includes(killer) ||
      !this.players.includes(victim)
    ) return { kind: 'ignored' as const };
    let key = killer;
    if (this.config.mode === 'TDM') {
      const killerTeam = this.teams.red.includes(killer) ? 'red' : 'blue';
      const victimTeam = this.teams.red.includes(victim) ? 'red' : 'blue';
      if (killerTeam === victimTeam) return { kind: 'ignored' as const };
      key = killerTeam;
    }
    const score = (this.scores.get(key) ?? 0) + 1;
    this.scores.set(key, score);
    if (score >= this.config.scoreLimit) {
      this.state = 'stopped';
      return { kind: 'winner' as const, winner: key, score };
    }
    return { kind: 'score' as const, scorer: key, score };
  }

  stop() {
    this.state = 'stopped';
    return { kind: 'stop' as const };
  }

  status() {
    return {
      state: this.state,
      players: [...this.players],
      scores: Object.fromEntries(this.scores),
      teams: { red: [...this.teams.red], blue: [...this.teams.blue] },
    };
  }
}
