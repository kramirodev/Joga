import * as SecureStore from 'expo-secure-store';

import { readTutorialSeen, writeTutorialSeen, type TutorialStore } from './tutorial';

/**
 * Persistência local do tutorial, uma chave por conta.
 *
 * A lógica tolerante (valor inválido, erro de leitura/gravação) fica em
 * `tutorial.ts`, testável em Node; aqui só ligamos o SecureStore.
 */
const store: TutorialStore = {
  getItemAsync: (key) => SecureStore.getItemAsync(key),
  setItemAsync: (key, value) => SecureStore.setItemAsync(key, value),
};

export function loadTutorialSeen(userId: string): Promise<number | null> {
  return readTutorialSeen(store, userId);
}

export function saveTutorialSeen(userId: string, version?: number): Promise<boolean> {
  return writeTutorialSeen(store, userId, version);
}
