let gameSessionActive = false

export function isGameSessionActive(): boolean {
  return gameSessionActive
}

export function setGameSessionActive(active: boolean) {
  gameSessionActive = active
}
