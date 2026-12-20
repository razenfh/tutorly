import * as Crypto from 'expo-crypto';
import * as SQLite from 'expo-sqlite';
import * as SecureStore from 'expo-secure-store';
const {createVault,createCourseCache}=require('./localVault');

export const vault=createVault(Crypto,SecureStore);
export const courseCache=createCourseCache(SQLite,vault);
