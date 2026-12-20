IF OBJECT_ID(N'[__EFMigrationsHistory]') IS NULL
BEGIN
    CREATE TABLE [__EFMigrationsHistory] (
        [MigrationId] nvarchar(150) NOT NULL,
        [ProductVersion] nvarchar(32) NOT NULL,
        CONSTRAINT [PK___EFMigrationsHistory] PRIMARY KEY ([MigrationId])
    );
END;
GO

BEGIN TRANSACTION;
CREATE TABLE [Collections] (
    [Id] int NOT NULL IDENTITY,
    [Name] nvarchar(80) NOT NULL,
    [OwnerId] int NOT NULL,
    CONSTRAINT [PK_Collections] PRIMARY KEY ([Id])
);

CREATE TABLE [Quotes] (
    [Id] int NOT NULL IDENTITY,
    [OwnerId] int NOT NULL,
    [Author] nvarchar(200) NOT NULL,
    [Text] nvarchar(1000) NOT NULL,
    [IsDeleted] bit NOT NULL,
    CONSTRAINT [PK_Quotes] PRIMARY KEY ([Id])
);

CREATE TABLE [Users] (
    [Id] int NOT NULL IDENTITY,
    [Email] nvarchar(256) NOT NULL,
    [PasswordHash] nvarchar(max) NOT NULL,
    CONSTRAINT [PK_Users] PRIMARY KEY ([Id])
);

CREATE TABLE [CollectionItems] (
    [QuoteId] int NOT NULL,
    [CollectionId] int NOT NULL,
    [AddedAt] datetime2 NOT NULL,
    CONSTRAINT [PK_CollectionItems] PRIMARY KEY ([CollectionId], [QuoteId]),
    CONSTRAINT [FK_CollectionItems_Collections_CollectionId] FOREIGN KEY ([CollectionId]) REFERENCES [Collections] ([Id]) ON DELETE CASCADE
);

CREATE TABLE [RefreshTokens] (
    [Id] int NOT NULL IDENTITY,
    [Token] nvarchar(128) NOT NULL,
    [UserId] int NOT NULL,
    [ExpiresAt] datetime2 NOT NULL,
    [RevokedAt] datetime2 NULL,
    [ReplacedByToken] nvarchar(128) NULL,
    [FamilyId] uniqueidentifier NOT NULL,
    CONSTRAINT [PK_RefreshTokens] PRIMARY KEY ([Id]),
    CONSTRAINT [FK_RefreshTokens_Users_UserId] FOREIGN KEY ([UserId]) REFERENCES [Users] ([Id]) ON DELETE CASCADE
);

CREATE INDEX [IX_RefreshTokens_FamilyId] ON [RefreshTokens] ([FamilyId]);

CREATE UNIQUE INDEX [IX_RefreshTokens_Token] ON [RefreshTokens] ([Token]);

CREATE INDEX [IX_RefreshTokens_UserId] ON [RefreshTokens] ([UserId]);

CREATE UNIQUE INDEX [IX_Users_Email] ON [Users] ([Email]);

INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion])
VALUES (N'20261209144708_InitialSqlServer', N'10.0.0');

COMMIT;
GO

BEGIN TRANSACTION;
ALTER TABLE [Users] ADD [CreatedAt] datetimeoffset NOT NULL DEFAULT '2026-12-14T00:00:00.0000000+00:00';

DECLARE @var nvarchar(max);
SELECT @var = QUOTENAME([d].[name])
FROM [sys].[default_constraints] [d]
INNER JOIN [sys].[columns] [c] ON [d].[parent_column_id] = [c].[column_id] AND [d].[parent_object_id] = [c].[object_id]
WHERE ([d].[parent_object_id] = OBJECT_ID(N'[Users]') AND [c].[name] = N'CreatedAt');
IF @var IS NOT NULL EXEC(N'ALTER TABLE [Users] DROP CONSTRAINT ' + @var + ';');

ALTER TABLE [Quotes] ADD [CreatedAt] datetimeoffset NOT NULL DEFAULT '2026-12-14T00:00:00.0000000+00:00';

DECLARE @var1 nvarchar(max);
SELECT @var1 = QUOTENAME([d].[name])
FROM [sys].[default_constraints] [d]
INNER JOIN [sys].[columns] [c] ON [d].[parent_column_id] = [c].[column_id] AND [d].[parent_object_id] = [c].[object_id]
WHERE ([d].[parent_object_id] = OBJECT_ID(N'[Quotes]') AND [c].[name] = N'CreatedAt');
IF @var1 IS NOT NULL EXEC(N'ALTER TABLE [Quotes] DROP CONSTRAINT ' + @var1 + ';');

ALTER TABLE [Quotes] ADD [DeletedAt] datetimeoffset NULL;

ALTER TABLE [Quotes] ADD [UpdatedAt] datetimeoffset NULL;

ALTER TABLE [Collections] ADD [CreatedAt] datetimeoffset NOT NULL DEFAULT '2026-12-14T00:00:00.0000000+00:00';

DECLARE @var2 nvarchar(max);
SELECT @var2 = QUOTENAME([d].[name])
FROM [sys].[default_constraints] [d]
INNER JOIN [sys].[columns] [c] ON [d].[parent_column_id] = [c].[column_id] AND [d].[parent_object_id] = [c].[object_id]
WHERE ([d].[parent_object_id] = OBJECT_ID(N'[Collections]') AND [c].[name] = N'CreatedAt');
IF @var2 IS NOT NULL EXEC(N'ALTER TABLE [Collections] DROP CONSTRAINT ' + @var2 + ';');

ALTER TABLE [Collections] ADD [UpdatedAt] datetimeoffset NULL;

DECLARE @var3 nvarchar(max);
SELECT @var3 = QUOTENAME([d].[name])
FROM [sys].[default_constraints] [d]
INNER JOIN [sys].[columns] [c] ON [d].[parent_column_id] = [c].[column_id] AND [d].[parent_object_id] = [c].[object_id]
WHERE ([d].[parent_object_id] = OBJECT_ID(N'[CollectionItems]') AND [c].[name] = N'AddedAt');
IF @var3 IS NOT NULL EXEC(N'ALTER TABLE [CollectionItems] DROP CONSTRAINT ' + @var3 + ';');
ALTER TABLE [CollectionItems] ALTER COLUMN [AddedAt] datetimeoffset NOT NULL;

INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion])
VALUES (N'20261214065228_AddEntityTimestamps', N'10.0.0');

COMMIT;
GO

BEGIN TRANSACTION;
CREATE TABLE [QuoteLikes] (
    [QuoteId] int NOT NULL,
    [UserId] int NOT NULL,
    [LikedAt] datetimeoffset NOT NULL,
    CONSTRAINT [PK_QuoteLikes] PRIMARY KEY ([QuoteId], [UserId]),
    CONSTRAINT [FK_QuoteLikes_Quotes_QuoteId] FOREIGN KEY ([QuoteId]) REFERENCES [Quotes] ([Id]) ON DELETE CASCADE,
    CONSTRAINT [FK_QuoteLikes_Users_UserId] FOREIGN KEY ([UserId]) REFERENCES [Users] ([Id]) ON DELETE CASCADE
);

CREATE INDEX [IX_QuoteLikes_UserId] ON [QuoteLikes] ([UserId]);

INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion])
VALUES (N'20261214115700_AddQuoteLikes', N'10.0.0');

COMMIT;
GO

BEGIN TRANSACTION;
CREATE TABLE [Tags] (
    [TagId] int NOT NULL IDENTITY,
    [TagName] nvarchar(128) NOT NULL,
    [Category] nvarchar(32) NOT NULL,
    CONSTRAINT [PK_Tags] PRIMARY KEY ([TagId]),
    CONSTRAINT [CK_Tags_Category] CHECK (Category IN ('classic', 'modern'))
);

CREATE TABLE [QuoteTags] (
    [QuoteId] int NOT NULL,
    [TagId] int NOT NULL,
    CONSTRAINT [PK_QuoteTags] PRIMARY KEY ([QuoteId], [TagId]),
    CONSTRAINT [FK_QuoteTags_Quotes_QuoteId] FOREIGN KEY ([QuoteId]) REFERENCES [Quotes] ([Id]) ON DELETE CASCADE,
    CONSTRAINT [FK_QuoteTags_Tags_TagId] FOREIGN KEY ([TagId]) REFERENCES [Tags] ([TagId]) ON DELETE CASCADE
);

CREATE INDEX [IX_QuoteTags_TagId] ON [QuoteTags] ([TagId]);

CREATE UNIQUE INDEX [IX_Tags_TagName_Category] ON [Tags] ([TagName], [Category]);

INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion])
VALUES (N'20261215051529_AddTagsAndQuoteTags', N'10.0.0');

COMMIT;
GO

