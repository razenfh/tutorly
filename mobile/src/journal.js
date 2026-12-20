import { AppState } from 'react-native';
import * as SQLite from 'expo-sqlite';
import { tr } from './tr';
import { vault } from './persistence';
const core=require('./journalCore');

export function createJournal(api,rand,acct){
  return core.createJournal(api,rand,acct,{SQLite,AppState,tr,vault});
}
