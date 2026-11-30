-- fileshare Cloudflare D1 schema (dates are epoch milliseconds)
CREATE TABLE IF NOT EXISTS "Share" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "token" TEXT NOT NULL UNIQUE,
  "filename" TEXT NOT NULL,
  "mime" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "passwordHash" TEXT,
  "password" TEXT,
  "owner" TEXT,
  "downloads" INTEGER NOT NULL DEFAULT 0,
  "maxDownloads" INTEGER,
  "expiresAt" INTEGER,
  "createdAt" INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS "SiteConfig" (
  "key" TEXT PRIMARY KEY,
  "value" TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS "AppUser" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "username" TEXT NOT NULL UNIQUE,
  "password" TEXT NOT NULL,
  "email" TEXT,
  "role" TEXT NOT NULL DEFAULT 'member',
  "status" TEXT NOT NULL DEFAULT 'pending',
  "quotaMB" INTEGER NOT NULL DEFAULT 500,
  "maxFileMB" INTEGER NOT NULL DEFAULT 100,
  "allowedTypes" TEXT NOT NULL DEFAULT '',
  "fetchAccess" TEXT NOT NULL DEFAULT 'none',
  "createdAt" INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS "GuestMessage" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS "VerifyCode" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "email" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "expiresAt" INTEGER NOT NULL,
  "createdAt" INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS "EventLog" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "actor" TEXT NOT NULL DEFAULT '',
  "type" TEXT NOT NULL,
  "detail" TEXT NOT NULL DEFAULT '',
  "ip" TEXT NOT NULL DEFAULT '',
  "createdAt" INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS "WatchUrl" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "url" TEXT NOT NULL,
  "name" TEXT NOT NULL DEFAULT '',
  "remark" TEXT NOT NULL DEFAULT '',
  "owner" TEXT NOT NULL,
  "slug" TEXT,
  "shareToken" TEXT,
  "mode" TEXT NOT NULL DEFAULT 'manual',
  "saveMode" TEXT NOT NULL DEFAULT 'overwrite',
  "retryEveryMin" INTEGER,
  "retryForHours" REAL,
  "retryStartedAt" INTEGER,
  "intervalMin" INTEGER,
  "dailyTime" TEXT,
  "enabled" INTEGER NOT NULL DEFAULT 1,
  "lastFetchedAt" INTEGER,
  "lastStatus" TEXT,
  "createdAt" INTEGER NOT NULL
);
