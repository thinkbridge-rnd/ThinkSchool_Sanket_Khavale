
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using QuotesApi.Models;
using QuotesApi.ValueObject;

namespace QuotesApi.Data;

public sealed class ApplicationDbContext(
    DbContextOptions<ApplicationDbContext> options)
    : DbContext(options)
{
    public DbSet<Quote> Quotes => Set<Quote>();

    public DbSet<Collection> Collections => Set<Collection>();

    public DbSet<QuoteLike> QuoteLikes => Set<QuoteLike>();

    public DbSet<User> Users => Set<User>();

    public DbSet<Tag> Tags => Set<Tag>();

    public DbSet<QuoteTag> QuoteTags => Set<QuoteTag>();
    public DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>(); // Add DbSet for RefreshToken

    public DbSet<OutboxMessage> OutboxMessages => Set<OutboxMessage>();

    public DbSet<ProcessedMessage> ProcessedMessages => Set<ProcessedMessage>();

    public DbSet<QuoteAnalytics> QuoteAnalytics => Set<QuoteAnalytics>();

    public DbSet<CollectionActivity> CollectionActivities => Set<CollectionActivity>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<User>(entity =>
        {
            entity.HasKey(user => user.Id);

            entity.Property(user => user.Email)
                .HasMaxLength(User.MaxEmailLength)
                .IsRequired();

            entity.HasIndex(user => user.Email)
                .IsUnique();

            entity.Property(user => user.PasswordHash)
                .IsRequired();

            entity.Property(user => user.CreatedAt)
    .IsRequired();
        });

        modelBuilder.Entity<QuoteLike>(entity =>
        {
            entity.ToTable("QuoteLikes");

            entity.HasKey(like => new
            {
                like.QuoteId,
                like.UserId
            });

            entity.Property(like => like.LikedAt)
                .IsRequired();

            entity.HasIndex(like => like.UserId);

            entity.HasOne<Quote>()
                .WithMany()
                .HasForeignKey(like => like.QuoteId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne<User>()
                .WithMany()
                .HasForeignKey(like => like.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // Quote aggregate configuration
        modelBuilder.Entity<Quote>(entity =>
        {
            entity.HasKey(quote => quote.Id);

            entity.Property(quote => quote.Author)
                .HasMaxLength(Quote.MaxAuthorLength)
                .IsRequired();

            entity.Property(quote => quote.OwnerId)
                .IsRequired();

            entity.Property(quote => quote.CreatedAt)
    .IsRequired();

            entity.Property(quote => quote.UpdatedAt);

            entity.Property(quote => quote.DeletedAt);

            // Text is getter-only, so it must be mapped explicitly (EF uses its backing field).
            // Throw if anything tries to change it after the quote has been saved.
            entity.Property(quote => quote.Text)
                .HasMaxLength(Quote.MaxTextLength)
                .IsRequired()
                .Metadata.SetAfterSaveBehavior(PropertySaveBehavior.Throw);

            entity.Property(quote => quote.IsDeleted)
                .IsRequired();

            // Soft-deleted quotes are invisible to normal queries.
            entity.HasQueryFilter(quote => !quote.IsDeleted);
        });

        // Collection aggregate configuration
        modelBuilder.Entity<Collection>(entity =>
        {
            entity.ToTable("Collections");

            entity.HasKey(collection => collection.Id);

            entity.Property(collection => collection.Name)
                .HasMaxLength(80)
                .IsRequired();

            entity.Property(collection => collection.OwnerId)
                .IsRequired();

            entity.Property(collection => collection.CreatedAt)
    .IsRequired();

            entity.Property(collection => collection.UpdatedAt);

            // CollectionItem is an owned value object
            entity.OwnsMany(collection => collection.Items, item =>
            {
                item.ToTable("CollectionItems");

                item.WithOwner()
                    .HasForeignKey("CollectionId");

                item.Property(value => value.QuoteId)
                    .IsRequired()
                    .ValueGeneratedNever();

                item.Property(value => value.AddedAt)
                    .IsRequired();

                // QuoteId is unique within each Collection
                item.HasKey("CollectionId", nameof(CollectionItem.QuoteId));
            });

            entity.Navigation(collection => collection.Items)
                .UsePropertyAccessMode(PropertyAccessMode.Field);
        });

        modelBuilder.Entity<RefreshToken>(entity =>
        {
            entity.HasKey(token => token.Id);

            entity.Property(token => token.Token)
                .IsRequired()
                .HasMaxLength(128);

            entity.HasIndex(token => token.FamilyId); // Index for FamilyId to optimize queries for token families

            entity.HasIndex(token => token.Token)
                .IsUnique(); // Ensure that the token is unique

            entity.Property(token => token.ReplacedByToken)
                .HasMaxLength(128);

            entity.HasOne(token => token.User)
                .WithMany()
                .HasForeignKey(token => token.UserId)
                .OnDelete(DeleteBehavior.Cascade); // Ensure that when a user is deleted, their refresh tokens are also deleted
        });

        // Tag and QuoteTag configuration
        modelBuilder.Entity<Tag>(entity =>
        {
            entity.ToTable("Tags", table =>
            {
                table.HasCheckConstraint(
                    "CK_Tags_Category",
                    "Category IN ('classic', 'modern')");
            });

            entity.HasKey(tag => tag.TagId);

            entity.Property(tag => tag.TagName)
                .HasMaxLength(128)
                .IsRequired();

            entity.Property(tag => tag.Category)
                .HasMaxLength(32)
                .IsRequired();

            // Same tag name can exist in different categories.
            entity.HasIndex(tag => new
            {
                tag.TagName,
                tag.Category
            }).IsUnique();
        });

        modelBuilder.Entity<QuoteTag>(entity =>
        {
            entity.ToTable("QuoteTags");

            // Composite primary key
            entity.HasKey(qt => new
            {
                qt.QuoteId,
                qt.TagId
            });

            // Quote relationship
            entity.HasOne(qt => qt.Quote)
                .WithMany()
                .HasForeignKey(qt => qt.QuoteId)
                .OnDelete(DeleteBehavior.Cascade);

            // Tag relationship
            entity.HasOne(qt => qt.Tag)
                .WithMany()
                .HasForeignKey(qt => qt.TagId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasIndex(qt => qt.TagId);
        });

        // Messaging configuration
        modelBuilder.Entity<OutboxMessage>(entity =>
        {
            entity.ToTable("OutboxMessages");

            entity.HasKey(message => message.Id);

            entity.HasIndex(message => message.MessageId)
                .IsUnique();

            entity.Property(message => message.EventType)
                .HasMaxLength(OutboxMessage.MaxEventTypeLength)
                .IsRequired();

            entity.Property(message => message.Payload)
                .HasMaxLength(OutboxMessage.MaxPayloadLength)
                .IsRequired();

            entity.Property(message => message.LastError)
                .HasMaxLength(OutboxMessage.MaxLastErrorLength);

            // Only pending rows are indexed, so polling ignores published history.
            entity.HasIndex(message => message.NextAttemptAtUtc)
                .HasFilter("[PublishedAtUtc] IS NULL");
        });

        modelBuilder.Entity<ProcessedMessage>(entity =>
        {
            entity.ToTable("ProcessedMessages");

            // The unique constraint that makes consumers idempotent.
            entity.HasKey(message => new
            {
                message.ConsumerName,
                message.MessageId
            });

            entity.Property(message => message.ConsumerName)
                .HasMaxLength(ProcessedMessage.MaxConsumerNameLength);
        });

        modelBuilder.Entity<QuoteAnalytics>(entity =>
        {
            entity.ToTable("QuoteAnalytics");

            // No foreign key to Quotes: an event about a deleted quote is still valid.
            entity.HasKey(analytics => analytics.QuoteId);

            entity.Property(analytics => analytics.QuoteId)
                .ValueGeneratedNever();
        });

        modelBuilder.Entity<CollectionActivity>(entity =>
        {
            entity.ToTable("CollectionActivities");

            entity.HasKey(activity => activity.Id);

            entity.Property(activity => activity.ActivityType)
                .HasMaxLength(CollectionActivity.MaxActivityTypeLength)
                .IsRequired();

            entity.HasIndex(activity => new
            {
                activity.CollectionId,
                activity.MessageId
            }).IsUnique();

            entity.HasOne<Collection>()
                .WithMany()
                .HasForeignKey(activity => activity.CollectionId)
                .OnDelete(DeleteBehavior.Cascade);
        });

    }
}
