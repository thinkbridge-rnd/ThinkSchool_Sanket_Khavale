using Microsoft.Data.SqlClient;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace QuotesApi.Infrastructure;

public static class DbUpdateExceptionExtensions
{
    // SQL Server: duplicate key in a unique index.
    private const int SqlServerUniqueIndexViolation = 2601;

    // SQL Server: violation of a PRIMARY KEY or UNIQUE constraint.
    private const int SqlServerUniqueConstraintViolation = 2627;

    // SQLite: SQLITE_CONSTRAINT primary result code.
    private const int SqliteConstraint = 19;

    // SQLite: SQLITE_CONSTRAINT_UNIQUE extended result code.
    private const int SqliteConstraintUnique = 2067;

    // SQLite: SQLITE_CONSTRAINT_PRIMARYKEY extended result code.
    private const int SqliteConstraintPrimaryKey = 1555;

    /// <summary>
    /// Returns true when the update failed because a unique index, unique
    /// constraint or primary key already contains the inserted key, on either
    /// SQL Server (the application database) or SQLite (unit tests).
    /// Other constraint failures (foreign key, check, not null, triggers)
    /// are not treated as duplicates.
    /// </summary>
    public static bool IsUniqueConstraintViolation(this DbUpdateException exception) =>
        exception.InnerException switch
        {
            SqlException sqlException =>
                sqlException.Number is SqlServerUniqueIndexViolation
                    or SqlServerUniqueConstraintViolation,

            SqliteException sqliteException =>
                sqliteException.SqliteErrorCode == SqliteConstraint &&
                sqliteException.SqliteExtendedErrorCode is SqliteConstraintUnique
                    or SqliteConstraintPrimaryKey,

            _ => false
        };
}
