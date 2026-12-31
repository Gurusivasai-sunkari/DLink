import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.session import Base
from app.models.enums import (
    CommunityCategory,
    KeywordSeverity,
    MediaStatus,
    ModerationStatus,
    ReportStatus,
    UserRole,
)


def _new_id() -> str:
    return uuid.uuid4().hex[:24]


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "User"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    email: Mapped[str | None] = mapped_column(String(255), unique=True, nullable=True)
    collegeEmail: Mapped[str | None] = mapped_column(String(255), unique=True, nullable=True)
    googleId: Mapped[str | None] = mapped_column(String(255), unique=True, nullable=True)
    registrationNumber: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    officialName: Mapped[str | None] = mapped_column(String(160), nullable=True)
    dateOfBirth: Mapped[str | None] = mapped_column(String(10), nullable=True)
    passwordHash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    displayName: Mapped[str] = mapped_column(String(120), nullable=False)
    handle: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    department: Mapped[str] = mapped_column(String(80), default="CSE", nullable=False)
    semester: Mapped[str] = mapped_column(String(32), default="Sem 1", nullable=False)
    year: Mapped[str] = mapped_column(String(32), default="1st Year", nullable=False)
    bio: Mapped[str] = mapped_column(Text, default="", nullable=False)
    avatarId: Mapped[str | None] = mapped_column(String(32), nullable=True)
    profileSetupState: Mapped[str | None] = mapped_column(String(20), nullable=True)
    interests: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    skills: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    role: Mapped[UserRole] = mapped_column(Enum(UserRole, name="UserRole"), default=UserRole.STUDENT, nullable=False)
    strikeCount: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    isSuspended: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    mustChangePassword: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    tokenVersion: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    onboardingCompleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    termsAcceptedVersion: Mapped[str | None] = mapped_column(String(32), nullable=True)
    termsAcceptedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    defaultAnonymous: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    discoverable: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    displayNameChangeCount: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    posts: Mapped[list["Post"]] = relationship(back_populates="author", cascade="all, delete-orphan")
    comments: Mapped[list["Comment"]] = relationship(back_populates="author", cascade="all, delete-orphan")
    reactions: Mapped[list["PostReaction"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    bookmarks: Mapped[list["Bookmark"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    memberships: Mapped[list["CommunityMember"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    messages: Mapped[list["CommunityMessage"]] = relationship(back_populates="author", cascade="all, delete-orphan")
    reports: Mapped[list["Report"]] = relationship(
        back_populates="reporter",
        cascade="all, delete-orphan",
        foreign_keys="Report.reporterId",
    )
    appeals: Mapped[list["Appeal"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    auditLogs: Mapped[list["AuditLog"]] = relationship(back_populates="admin", cascade="all, delete-orphan")
    doubts: Mapped[list["StudyDoubt"]] = relationship(back_populates="author", cascade="all, delete-orphan")
    doubtAnswers: Mapped[list["DoubtAnswer"]] = relationship(back_populates="author", cascade="all, delete-orphan")
    notes: Mapped[list["StudyNote"]] = relationship(back_populates="uploader", cascade="all, delete-orphan")
    eventInterests: Mapped[list["EventInterest"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    eventReminders: Mapped[list["EventReminder"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    notifications: Mapped[list["Notification"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    mediaAssets: Mapped[list["MediaAsset"]] = relationship(back_populates="owner", cascade="all, delete-orphan")

    __table_args__ = (
        Index("User_email_idx", "email"),
        Index("User_collegeEmail_idx", "collegeEmail"),
        Index("User_registrationNumber_idx", "registrationNumber"),
        Index("User_role_idx", "role"),
        Index("User_isSuspended_idx", "isSuspended"),
        Index("User_onboardingCompleted_idx", "onboardingCompleted"),
        Index("User_strikeCount_isSuspended_idx", "strikeCount", "isSuspended"),
    )


class Community(Base):
    __tablename__ = "Community"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    name: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    category: Mapped[CommunityCategory] = mapped_column(Enum(CommunityCategory, name="CommunityCategory"), nullable=False)
    visibility: Mapped[str] = mapped_column(String(20), default="PUBLIC", nullable=False)
    purpose: Mapped[str] = mapped_column(Text, default="", nullable=False)
    department: Mapped[str | None] = mapped_column(String(80), nullable=True)
    hostel: Mapped[str | None] = mapped_column(String(80), nullable=True)
    clubType: Mapped[str | None] = mapped_column(String(80), nullable=True)
    interestTags: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    logoUrl: Mapped[str | None] = mapped_column(String(500), nullable=True)
    coverUrl: Mapped[str | None] = mapped_column(String(500), nullable=True)
    rules: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    isActive: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    isArchived: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    members: Mapped[list["CommunityMember"]] = relationship(back_populates="community", cascade="all, delete-orphan")
    posts: Mapped[list["Post"]] = relationship(back_populates="community")
    messages: Mapped[list["CommunityMessage"]] = relationship(back_populates="community", cascade="all, delete-orphan")

    __table_args__ = (
        Index("Community_category_idx", "category"),
        Index("Community_active_archived_category_idx", "isActive", "isArchived", "category"),
    )


class CommunityMember(Base):
    __tablename__ = "CommunityMember"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    communityId: Mapped[str] = mapped_column(ForeignKey("Community.id", ondelete="CASCADE"), nullable=False)
    role: Mapped[str] = mapped_column(String(30), default="MEMBER", nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="JOINED", nullable=False)
    isModerator: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    joinedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    user: Mapped["User"] = relationship(back_populates="memberships")
    community: Mapped["Community"] = relationship(back_populates="members")

    __table_args__ = (
        UniqueConstraint("userId", "communityId", name="CommunityMember_userId_communityId_key"),
        Index("CommunityMember_communityId_idx", "communityId"),
    )


class Post(Base):
    __tablename__ = "Post"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    communityId: Mapped[str | None] = mapped_column(ForeignKey("Community.id", ondelete="SET NULL"), nullable=True)
    category: Mapped[str] = mapped_column(String(50), nullable=False)
    isAnonymous: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    authorId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    title: Mapped[str | None] = mapped_column(String(200), nullable=True)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    imageUrls: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    tags: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    pollJson: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    isAnnouncement: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    isSharedToCampus: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false", nullable=False)
    confessionTargetName: Mapped[str | None] = mapped_column(String(120), nullable=True)
    isArchived: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    moderationStatus: Mapped[ModerationStatus] = mapped_column(
        Enum(ModerationStatus, name="ModerationStatus"), default=ModerationStatus.PUBLISHED, nullable=False
    )
    moderationEvidence: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    clientSubmissionId: Mapped[str | None] = mapped_column(String(80), nullable=True)
    submissionFingerprint: Mapped[str | None] = mapped_column(String(64), nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    author: Mapped["User"] = relationship(back_populates="posts")
    community: Mapped["Community | None"] = relationship(back_populates="posts")
    comments: Mapped[list["Comment"]] = relationship(back_populates="post", cascade="all, delete-orphan")
    reactions: Mapped[list["PostReaction"]] = relationship(back_populates="post", cascade="all, delete-orphan")
    bookmarks: Mapped[list["Bookmark"]] = relationship(back_populates="post", cascade="all, delete-orphan")
    pollVotes: Mapped[list["PollVote"]] = relationship(back_populates="post", cascade="all, delete-orphan")
    postHashtags: Mapped[list["PostHashtag"]] = relationship(back_populates="post", cascade="all, delete-orphan")
    views: Mapped[list["PostView"]] = relationship(back_populates="post", cascade="all, delete-orphan")

    __table_args__ = (
        Index("Post_moderationStatus_createdAt_idx", "moderationStatus", "createdAt"),
        Index("Post_communityId_moderationStatus_createdAt_idx", "communityId", "moderationStatus", "createdAt"),
        Index("Post_isSharedToCampus_moderationStatus_createdAt_idx", "isSharedToCampus", "moderationStatus", "createdAt"),
        Index("Post_category_moderationStatus_idx", "category", "moderationStatus"),
        Index("Post_authorId_idx", "authorId"),
        Index("Post_authorId_isArchived_idx", "authorId", "isArchived"),
        UniqueConstraint("authorId", "clientSubmissionId", name="Post_authorId_clientSubmissionId_key"),
    )


class UserSession(Base):
    __tablename__ = "UserSession"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    expiresAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revokedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    __table_args__ = (
        Index("UserSession_userId_revokedAt_idx", "userId", "revokedAt"),
    )


class Bookmark(Base):
    __tablename__ = "Bookmark"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    postId: Mapped[str] = mapped_column(ForeignKey("Post.id", ondelete="CASCADE"), nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    user: Mapped["User"] = relationship(back_populates="bookmarks")
    post: Mapped["Post"] = relationship(back_populates="bookmarks")

    __table_args__ = (
        UniqueConstraint("userId", "postId", name="Bookmark_userId_postId_key"),
        Index("Bookmark_userId_createdAt_idx", "userId", "createdAt"),
        Index("Bookmark_postId_idx", "postId"),
    )


class PostReaction(Base):
    __tablename__ = "PostReaction"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    postId: Mapped[str] = mapped_column(ForeignKey("Post.id", ondelete="CASCADE"), nullable=False)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    type: Mapped[str] = mapped_column(String(30), nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    post: Mapped["Post"] = relationship(back_populates="reactions")
    user: Mapped["User"] = relationship(back_populates="reactions")

    __table_args__ = (
        UniqueConstraint("postId", "userId", name="PostReaction_postId_userId_key"),
        Index("PostReaction_postId_idx", "postId"),
        Index("PostReaction_userId_createdAt_idx", "userId", "createdAt"),
    )


class Comment(Base):
    __tablename__ = "Comment"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    postId: Mapped[str] = mapped_column(ForeignKey("Post.id", ondelete="CASCADE"), nullable=False)
    authorId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    parentId: Mapped[str | None] = mapped_column(ForeignKey("Comment.id", ondelete="CASCADE"), nullable=True)
    isAnonymous: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    moderationStatus: Mapped[ModerationStatus] = mapped_column(
        Enum(ModerationStatus, name="ModerationStatus"), default=ModerationStatus.PUBLISHED, nullable=False
    )
    moderationEvidence: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    post: Mapped["Post"] = relationship(back_populates="comments")
    author: Mapped["User"] = relationship(back_populates="comments")
    parent: Mapped["Comment | None"] = relationship(remote_side=[id], back_populates="replies")
    replies: Mapped[list["Comment"]] = relationship(back_populates="parent", cascade="all, delete-orphan")
    likes: Mapped[list["CommentLike"]] = relationship(back_populates="comment", cascade="all, delete-orphan")

    __table_args__ = (
        Index("Comment_postId_moderationStatus_createdAt_idx", "postId", "moderationStatus", "createdAt"),
        Index("Comment_parentId_idx", "parentId"),
        Index("Comment_authorId_createdAt_idx", "authorId", "createdAt"),
    )


class CommunityMessage(Base):
    __tablename__ = "CommunityMessage"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    communityId: Mapped[str] = mapped_column(ForeignKey("Community.id", ondelete="CASCADE"), nullable=False)
    authorId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    clientMessageId: Mapped[str | None] = mapped_column(String(80), nullable=True)
    isAnonymous: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    imageUrl: Mapped[str | None] = mapped_column(String(500), nullable=True)
    fileName: Mapped[str | None] = mapped_column(String(200), nullable=True)
    replyToId: Mapped[str | None] = mapped_column(ForeignKey("CommunityMessage.id", ondelete="SET NULL"), nullable=True)
    reactionsJson: Mapped[dict[str, int]] = mapped_column(JSON, default=dict, nullable=False)
    moderationStatus: Mapped[ModerationStatus] = mapped_column(
        Enum(ModerationStatus, name="ModerationStatus"), default=ModerationStatus.PUBLISHED, nullable=False
    )
    moderationEvidence: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    community: Mapped["Community"] = relationship(back_populates="messages")
    author: Mapped["User"] = relationship(back_populates="messages")
    replyTo: Mapped["CommunityMessage | None"] = relationship(remote_side=[id], back_populates="replies")
    replies: Mapped[list["CommunityMessage"]] = relationship(back_populates="replyTo")

    __table_args__ = (
        Index("CommunityMessage_communityId_moderationStatus_createdAt_idx", "communityId", "moderationStatus", "createdAt"),
        UniqueConstraint(
            "communityId",
            "authorId",
            "clientMessageId",
            name="CommunityMessage_communityId_authorId_clientMessageId_key",
        ),
    )


class ModerationKeyword(Base):
    __tablename__ = "ModerationKeyword"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    word: Mapped[str] = mapped_column(String(200), unique=True, nullable=False)
    language: Mapped[str] = mapped_column(String(20), default="en", nullable=False)
    source: Mapped[str] = mapped_column(String(20), default="CUSTOM", nullable=False)
    classification: Mapped[str] = mapped_column(String(30), default="TARGETED_HARASSMENT", nullable=False)
    category: Mapped[str] = mapped_column(String(50), default="other", nullable=False)
    severity: Mapped[KeywordSeverity] = mapped_column(
        Enum(KeywordSeverity, name="KeywordSeverity"), default=KeywordSeverity.MEDIUM, nullable=False
    )
    isEnabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    createdById: Mapped[str | None] = mapped_column(String(36), nullable=True)
    updatedById: Mapped[str | None] = mapped_column(String(36), nullable=True)
    addedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    __table_args__ = (
        Index("ModerationKeyword_isEnabled_idx", "isEnabled"),
        Index("ModerationKeyword_category_idx", "category"),
        Index("ModerationKeyword_language_idx", "language"),
    )


class Report(Base):
    __tablename__ = "Report"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    reporterId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    targetType: Mapped[str] = mapped_column(String(50), nullable=False)
    targetId: Mapped[str] = mapped_column(String(64), nullable=False)
    snippet: Mapped[str] = mapped_column(Text, nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[ReportStatus] = mapped_column(
        Enum(ReportStatus, name="ReportStatus"), default=ReportStatus.PENDING, nullable=False
    )
    severity: Mapped[str] = mapped_column(String(20), default="MEDIUM", nullable=False)
    communityId: Mapped[str | None] = mapped_column(String(36), nullable=True)
    reportedUserId: Mapped[str | None] = mapped_column(ForeignKey("User.id", ondelete="SET NULL"), nullable=True)
    assignedAdminId: Mapped[str | None] = mapped_column(ForeignKey("User.id", ondelete="SET NULL"), nullable=True)
    resolvedById: Mapped[str | None] = mapped_column(ForeignKey("User.id", ondelete="SET NULL"), nullable=True)
    resolutionAction: Mapped[str | None] = mapped_column(String(60), nullable=True)
    resolutionReason: Mapped[str | None] = mapped_column(Text, nullable=True)
    resolvedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    reporter: Mapped["User"] = relationship(back_populates="reports", foreign_keys=[reporterId])

    __table_args__ = (
        UniqueConstraint("reporterId", "targetType", "targetId", name="Report_reporterId_targetType_targetId_key"),
        Index("Report_status_createdAt_idx", "status", "createdAt"),
        Index("Report_targetType_targetId_idx", "targetType", "targetId"),
        Index("Report_reportedUserId_idx", "reportedUserId"),
        Index("Report_communityId_idx", "communityId"),
    )


class Appeal(Base):
    __tablename__ = "Appeal"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    targetType: Mapped[str | None] = mapped_column(String(40), nullable=True)
    targetId: Mapped[str | None] = mapped_column(String(64), nullable=True)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(30), default="Pending", nullable=False)
    reviewedById: Mapped[str | None] = mapped_column(String(36), nullable=True)
    decisionReason: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    user: Mapped["User"] = relationship(back_populates="appeals")

    __table_args__ = (
        Index("Appeal_status_createdAt_idx", "status", "createdAt"),
        Index("Appeal_userId_target_idx", "userId", "targetType", "targetId"),
    )


class AuditLog(Base):
    __tablename__ = "AuditLog"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    adminId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    action: Mapped[str] = mapped_column(String(80), nullable=False)
    targetId: Mapped[str] = mapped_column(String(80), nullable=False)
    details: Mapped[str] = mapped_column(Text, nullable=False)
    metadataJson: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    admin: Mapped["User"] = relationship(back_populates="auditLogs")

    __table_args__ = (
        Index("AuditLog_createdAt_idx", "createdAt"),
        Index("AuditLog_adminId_idx", "adminId"),
    )


class StudyDoubt(Base):
    __tablename__ = "StudyDoubt"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    authorId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    subject: Mapped[str] = mapped_column(String(100), nullable=False)
    department: Mapped[str] = mapped_column(String(80), nullable=False)
    semester: Mapped[str] = mapped_column(String(30), nullable=False)
    category: Mapped[str] = mapped_column(String(60), nullable=False)
    title: Mapped[str] = mapped_column(String(220), nullable=False)
    details: Mapped[str] = mapped_column(Text, nullable=False)
    isAnonymous: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    solved: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    author: Mapped["User"] = relationship(back_populates="doubts")
    answers: Mapped[list["DoubtAnswer"]] = relationship(back_populates="doubt", cascade="all, delete-orphan")

    __table_args__ = (
        Index("StudyDoubt_department_semester_idx", "department", "semester"),
        Index("StudyDoubt_subject_idx", "subject"),
    )


class DoubtAnswer(Base):
    __tablename__ = "DoubtAnswer"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    doubtId: Mapped[str] = mapped_column(ForeignKey("StudyDoubt.id", ondelete="CASCADE"), nullable=False)
    authorId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    isAnonymous: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    upvotes: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    isAccepted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    doubt: Mapped["StudyDoubt"] = relationship(back_populates="answers")
    author: Mapped["User"] = relationship(back_populates="doubtAnswers")

    __table_args__ = (Index("DoubtAnswer_doubtId_upvotes_idx", "doubtId", "upvotes"),)


class StudyNote(Base):
    __tablename__ = "StudyNote"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    uploaderId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    subject: Mapped[str] = mapped_column(String(100), nullable=False)
    department: Mapped[str] = mapped_column(String(80), nullable=False)
    semester: Mapped[str] = mapped_column(String(30), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    fileType: Mapped[str] = mapped_column(String(20), nullable=False)
    fileUrl: Mapped[str | None] = mapped_column(String(500), nullable=True)
    previewText: Mapped[str] = mapped_column(Text, default="", nullable=False)
    downloads: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    uploader: Mapped["User"] = relationship(back_populates="notes")

    __table_args__ = (
        Index("StudyNote_department_semester_fileType_idx", "department", "semester", "fileType"),
        Index("StudyNote_subject_idx", "subject"),
    )


class CampusEvent(Base):
    __tablename__ = "CampusEvent"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    title: Mapped[str] = mapped_column(String(180), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    date: Mapped[str] = mapped_column(String(20), nullable=False)
    time: Mapped[str] = mapped_column(String(80), nullable=False)
    venue: Mapped[str] = mapped_column(String(150), nullable=False)
    category: Mapped[str] = mapped_column(String(60), nullable=False)
    organizer: Mapped[str] = mapped_column(String(120), default="SRM AP Administration", nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    interests: Mapped[list["EventInterest"]] = relationship(back_populates="event", cascade="all, delete-orphan")
    reminders: Mapped[list["EventReminder"]] = relationship(back_populates="event", cascade="all, delete-orphan")

    __table_args__ = (
        Index("CampusEvent_date_idx", "date"),
        Index("CampusEvent_category_idx", "category"),
    )


class EventInterest(Base):
    __tablename__ = "EventInterest"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    eventId: Mapped[str] = mapped_column(ForeignKey("CampusEvent.id", ondelete="CASCADE"), nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    user: Mapped["User"] = relationship(back_populates="eventInterests")
    event: Mapped["CampusEvent"] = relationship(back_populates="interests")

    __table_args__ = (
        UniqueConstraint("userId", "eventId", name="EventInterest_userId_eventId_key"),
        Index("EventInterest_eventId_idx", "eventId"),
    )


class EventReminder(Base):
    __tablename__ = "EventReminder"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    eventId: Mapped[str] = mapped_column(ForeignKey("CampusEvent.id", ondelete="CASCADE"), nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    user: Mapped["User"] = relationship(back_populates="eventReminders")
    event: Mapped["CampusEvent"] = relationship(back_populates="reminders")

    __table_args__ = (
        UniqueConstraint("userId", "eventId", name="EventReminder_userId_eventId_key"),
        Index("EventReminder_userId_idx", "userId"),
    )


class Notification(Base):
    __tablename__ = "Notification"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    category: Mapped[str] = mapped_column(String(50), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    targetSection: Mapped[str] = mapped_column(String(50), default="home", nullable=False)
    read: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    user: Mapped["User"] = relationship(back_populates="notifications")

    __table_args__ = (
        Index("Notification_userId_read_createdAt_idx", "userId", "read", "createdAt"),
        Index(
            "Notification_userId_createdAt_id_idx",
            "userId",
            createdAt.desc(),
            id.desc(),
        ),
    )


class MediaAsset(Base):
    __tablename__ = "MediaAsset"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    ownerId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    objectKey: Mapped[str] = mapped_column(String(500), unique=True, nullable=False)
    publicUrl: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    mimeType: Mapped[str] = mapped_column(String(100), nullable=False)
    extension: Mapped[str] = mapped_column(String(20), nullable=False)
    sizeBytes: Mapped[int] = mapped_column(Integer, nullable=False)
    purpose: Mapped[str] = mapped_column(String(50), nullable=False)
    mediaKind: Mapped[str] = mapped_column(
        String(20), default="image", server_default="image", nullable=False
    )
    durationSeconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    status: Mapped[MediaStatus] = mapped_column(
        Enum(MediaStatus, name="MediaStatus"), default=MediaStatus.PENDING_UPLOAD, nullable=False
    )
    variantsJson: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    expiresAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    owner: Mapped["User"] = relationship(back_populates="mediaAssets")
    attachments: Mapped[list["MediaAttachment"]] = relationship(
        back_populates="media", cascade="all, delete-orphan"
    )

    __table_args__ = (
        Index("MediaAsset_ownerId_status_createdAt_idx", "ownerId", "status", "createdAt"),
        Index("MediaAsset_status_expiresAt_idx", "status", "expiresAt"),
    )


class MediaAttachment(Base):
    __tablename__ = "MediaAttachment"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    mediaId: Mapped[str] = mapped_column(
        ForeignKey("MediaAsset.id", ondelete="CASCADE"), unique=True, nullable=False
    )
    targetType: Mapped[str] = mapped_column(String(40), nullable=False)
    targetId: Mapped[str] = mapped_column(String(36), nullable=False)
    position: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    media: Mapped["MediaAsset"] = relationship(back_populates="attachments")

    __table_args__ = (
        Index(
            "MediaAttachment_targetType_targetId_position_idx",
            "targetType",
            "targetId",
            "position",
        ),
    )


class PollVote(Base):
    __tablename__ = "PollVote"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    postId: Mapped[str] = mapped_column(ForeignKey("Post.id", ondelete="CASCADE"), nullable=False)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    optionId: Mapped[str] = mapped_column(String(80), nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    post: Mapped["Post"] = relationship(back_populates="pollVotes")

    __table_args__ = (
        UniqueConstraint("postId", "userId", name="PollVote_postId_userId_key"),
        Index("PollVote_postId_optionId_idx", "postId", "optionId"),
    )


class CommentLike(Base):
    __tablename__ = "CommentLike"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    commentId: Mapped[str] = mapped_column(ForeignKey("Comment.id", ondelete="CASCADE"), nullable=False)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    comment: Mapped["Comment"] = relationship(back_populates="likes")

    __table_args__ = (
        UniqueConstraint("commentId", "userId", name="CommentLike_commentId_userId_key"),
        Index("CommentLike_commentId_idx", "commentId"),
    )


class DailyQuestion(Base):
    __tablename__ = "DailyQuestion"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    prompt: Mapped[str] = mapped_column(String(400), nullable=False)
    suggestedById: Mapped[str | None] = mapped_column(
        ForeignKey("User.id", ondelete="SET NULL"), nullable=True
    )
    isAnonymous: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default="false", nullable=False
    )
    isActive: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    status: Mapped[str] = mapped_column(
        String(16), default="pending", server_default="pending", nullable=False
    )  # "pending" | "scheduled" | "live" | "past"
    scheduledAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    wentLiveAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    endedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    suggestedBy: Mapped["User | None"] = relationship(foreign_keys=[suggestedById])
    responses: Mapped[list["DailyQuestionResponse"]] = relationship(
        back_populates="question", cascade="all, delete-orphan"
    )


class DailyQuestionResponse(Base):
    __tablename__ = "DailyQuestionResponse"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    questionId: Mapped[str] = mapped_column(ForeignKey("DailyQuestion.id", ondelete="CASCADE"), nullable=False)
    authorId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    isAnonymous: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    moderationStatus: Mapped[ModerationStatus] = mapped_column(
        Enum(ModerationStatus, name="ModerationStatus"), default=ModerationStatus.PUBLISHED, nullable=False
    )
    moderationEvidence: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    question: Mapped["DailyQuestion"] = relationship(back_populates="responses")
    author: Mapped["User"] = relationship()
    reactions: Mapped[list["DailyQuestionResponseReaction"]] = relationship(
        back_populates="response", cascade="all, delete-orphan"
    )
    replies: Mapped[list["DailyQuestionResponseReply"]] = relationship(
        back_populates="response", cascade="all, delete-orphan"
    )

    __table_args__ = (
        UniqueConstraint("questionId", "authorId", name="DailyQuestionResponse_questionId_authorId_key"),
        Index("DailyQuestionResponse_questionId_createdAt_idx", "questionId", "createdAt"),
    )


class DailyQuestionResponseReaction(Base):
    __tablename__ = "DailyQuestionResponseReaction"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    responseId: Mapped[str] = mapped_column(
        ForeignKey("DailyQuestionResponse.id", ondelete="CASCADE"), nullable=False
    )
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    type: Mapped[str] = mapped_column(String(20), nullable=False)  # "like" | "fire" | "laugh"
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    response: Mapped["DailyQuestionResponse"] = relationship(back_populates="reactions")

    __table_args__ = (
        UniqueConstraint("responseId", "userId", name="DailyQuestionResponseReaction_responseId_userId_key"),
        Index("DailyQuestionResponseReaction_responseId_type_idx", "responseId", "type"),
    )


class DailyQuestionResponseReply(Base):
    __tablename__ = "DailyQuestionResponseReply"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    responseId: Mapped[str] = mapped_column(
        ForeignKey("DailyQuestionResponse.id", ondelete="CASCADE"), nullable=False
    )
    parentReplyId: Mapped[str | None] = mapped_column(
        ForeignKey("DailyQuestionResponseReply.id", ondelete="CASCADE"), nullable=True
    )
    authorId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    isAnonymous: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false", nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    moderationStatus: Mapped[ModerationStatus] = mapped_column(
        Enum(ModerationStatus, name="ModerationStatus"), default=ModerationStatus.PUBLISHED, nullable=False
    )
    moderationEvidence: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    response: Mapped["DailyQuestionResponse"] = relationship(back_populates="replies")
    author: Mapped["User"] = relationship()
    reactions: Mapped[list["DailyQuestionReplyReaction"]] = relationship(
        back_populates="reply", cascade="all, delete-orphan"
    )

    __table_args__ = (
        Index("DailyQuestionResponseReply_responseId_createdAt_idx", "responseId", "createdAt"),
        Index("DailyQuestionResponseReply_modStatus_createdAt_idx", "moderationStatus", "createdAt"),
    )


class DailyQuestionReplyReaction(Base):
    __tablename__ = "DailyQuestionReplyReaction"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    replyId: Mapped[str] = mapped_column(
        ForeignKey("DailyQuestionResponseReply.id", ondelete="CASCADE"), nullable=False
    )
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    type: Mapped[str] = mapped_column(String(20), nullable=False)  # "like" | "fire" | "laugh"
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    reply: Mapped["DailyQuestionResponseReply"] = relationship(back_populates="reactions")

    __table_args__ = (
        UniqueConstraint("replyId", "userId", name="DailyQuestionReplyReaction_replyId_userId_key"),
        Index("DailyQuestionReplyReaction_replyId_type_idx", "replyId", "type"),
    )


class CampusMeme(Base):
    __tablename__ = "CampusMeme"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    authorId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    isAnonymous: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    tag: Mapped[str] = mapped_column(String(80), default="SRM AP Campus Meme", nullable=False)
    caption: Mapped[str] = mapped_column(Text, nullable=False)
    imageUrl: Mapped[str | None] = mapped_column(String(500), nullable=True)
    moderationStatus: Mapped[ModerationStatus] = mapped_column(
        Enum(ModerationStatus, name="ModerationStatus"), default=ModerationStatus.PUBLISHED, nullable=False
    )
    moderationEvidence: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    author: Mapped["User"] = relationship()
    reactions: Mapped[list["CampusMemeReaction"]] = relationship(
        back_populates="meme", cascade="all, delete-orphan"
    )

    __table_args__ = (Index("CampusMeme_moderationStatus_createdAt_idx", "moderationStatus", "createdAt"),)


class CampusMemeReaction(Base):
    __tablename__ = "CampusMemeReaction"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    memeId: Mapped[str] = mapped_column(ForeignKey("CampusMeme.id", ondelete="CASCADE"), nullable=False)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    type: Mapped[str] = mapped_column(String(20), nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    meme: Mapped["CampusMeme"] = relationship(back_populates="reactions")

    __table_args__ = (
        UniqueConstraint("memeId", "userId", name="CampusMemeReaction_memeId_userId_key"),
        Index("CampusMemeReaction_memeId_idx", "memeId"),
    )


class CampusBattle(Base):
    __tablename__ = "CampusBattle"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    leftLabel: Mapped[str] = mapped_column(String(120), nullable=False)
    rightLabel: Mapped[str] = mapped_column(String(120), nullable=False)
    suggestedById: Mapped[str | None] = mapped_column(
        ForeignKey("User.id", ondelete="SET NULL"), nullable=True
    )
    isAnonymous: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default="false", nullable=False
    )
    isActive: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    status: Mapped[str] = mapped_column(
        String(16), default="pending", server_default="pending", nullable=False
    )  # "pending" | "scheduled" | "live" | "past"
    scheduledAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    wentLiveAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    endedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    suggestedBy: Mapped["User | None"] = relationship(foreign_keys=[suggestedById])
    votes: Mapped[list["CampusBattleVote"]] = relationship(
        back_populates="battle", cascade="all, delete-orphan"
    )


class CampusBattleVote(Base):
    __tablename__ = "CampusBattleVote"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    battleId: Mapped[str] = mapped_column(ForeignKey("CampusBattle.id", ondelete="CASCADE"), nullable=False)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    side: Mapped[str] = mapped_column(String(10), nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    battle: Mapped["CampusBattle"] = relationship(back_populates="votes")

    __table_args__ = (
        UniqueConstraint("battleId", "userId", name="CampusBattleVote_battleId_userId_key"),
        Index("CampusBattleVote_battleId_side_idx", "battleId", "side"),
    )


class CreativeEntry(Base):
    __tablename__ = "CreativeEntry"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    authorId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    kind: Mapped[str] = mapped_column(String(40), nullable=False)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    imageUrl: Mapped[str | None] = mapped_column(String(500), nullable=True)
    isAnonymous: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    moderationStatus: Mapped[ModerationStatus] = mapped_column(
        Enum(ModerationStatus, name="ModerationStatus"), default=ModerationStatus.PUBLISHED, nullable=False
    )
    moderationEvidence: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    author: Mapped["User"] = relationship()
    likes: Mapped[list["CreativeEntryLike"]] = relationship(
        back_populates="entry", cascade="all, delete-orphan"
    )

    __table_args__ = (Index("CreativeEntry_moderationStatus_createdAt_idx", "moderationStatus", "createdAt"),)


class CreativeEntryLike(Base):
    __tablename__ = "CreativeEntryLike"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    entryId: Mapped[str] = mapped_column(ForeignKey("CreativeEntry.id", ondelete="CASCADE"), nullable=False)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    entry: Mapped["CreativeEntry"] = relationship(back_populates="likes")

    __table_args__ = (
        UniqueConstraint("entryId", "userId", name="CreativeEntryLike_entryId_userId_key"),
        Index("CreativeEntryLike_entryId_idx", "entryId"),
    )


class CreativeEntryReaction(Base):
    __tablename__ = "CreativeEntryReaction"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    entryId: Mapped[str] = mapped_column(ForeignKey("CreativeEntry.id", ondelete="CASCADE"), nullable=False)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    type: Mapped[str] = mapped_column(String(20), nullable=False)  # "laugh" | "fire" | "skull"
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    entry: Mapped["CreativeEntry"] = relationship()

    __table_args__ = (
        UniqueConstraint("entryId", "userId", name="CreativeEntryReaction_entryId_userId_key"),
        Index("CreativeEntryReaction_entryId_type_idx", "entryId", "type"),
    )


class DisplayNameRequest(Base):
    __tablename__ = "DisplayNameRequest"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    previousName: Mapped[str] = mapped_column(String(120), nullable=False)
    requestedName: Mapped[str] = mapped_column(String(120), nullable=False)
    reason: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="PENDING", nullable=False)
    reviewedById: Mapped[str | None] = mapped_column(ForeignKey("User.id", ondelete="SET NULL"), nullable=True)
    decisionReason: Mapped[str | None] = mapped_column(Text, nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    reviewedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    user: Mapped["User"] = relationship(foreign_keys=[userId])
    reviewedBy: Mapped["User | None"] = relationship(foreign_keys=[reviewedById])

    __table_args__ = (
        Index("DisplayNameRequest_status_createdAt_idx", "status", "createdAt"),
        Index("DisplayNameRequest_userId_idx", "userId"),
    )


class PinkSlip(Base):
    __tablename__ = "PinkSlip"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    issuedById: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    slipNumber: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="ACTIVE", nullable=False)
    reportId: Mapped[str | None] = mapped_column(String(36), nullable=True)
    targetType: Mapped[str | None] = mapped_column(String(40), nullable=True)
    targetId: Mapped[str | None] = mapped_column(String(64), nullable=True)
    incidentKey: Mapped[str | None] = mapped_column(String(120), nullable=True)
    expiresAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reversedById: Mapped[str | None] = mapped_column(ForeignKey("User.id", ondelete="SET NULL"), nullable=True)
    reversedReason: Mapped[str | None] = mapped_column(Text, nullable=True)
    reversedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    user: Mapped["User"] = relationship(foreign_keys=[userId])
    issuedBy: Mapped["User"] = relationship(foreign_keys=[issuedById])
    reversedBy: Mapped["User | None"] = relationship(foreign_keys=[reversedById])

    __table_args__ = (
        Index("PinkSlip_userId_status_idx", "userId", "status"),
        Index("PinkSlip_createdAt_idx", "createdAt"),
        Index("PinkSlip_reportId_idx", "reportId"),
        Index(
            "PinkSlip_reportId_active_uidx",
            "reportId",
            unique=True,
            sqlite_where=text("\"reportId\" IS NOT NULL"),
            postgresql_where=text("\"reportId\" IS NOT NULL"),
        ),
        Index(
            "PinkSlip_userId_incidentKey_active_uidx",
            "userId",
            "incidentKey",
            unique=True,
            sqlite_where=text("\"incidentKey\" IS NOT NULL"),
            postgresql_where=text("\"incidentKey\" IS NOT NULL"),
        ),
    )


class Announcement(Base):
    __tablename__ = "Announcement"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    title: Mapped[str] = mapped_column(String(180), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    communityId: Mapped[str | None] = mapped_column(ForeignKey("Community.id", ondelete="SET NULL"), nullable=True)
    authorId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="PUBLISHED", nullable=False)
    publishedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    author: Mapped["User"] = relationship(foreign_keys=[authorId])

    __table_args__ = (Index("Announcement_status_createdAt_idx", "status", "createdAt"),)


class GovernanceSetting(Base):
    __tablename__ = "GovernanceSetting"

    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    valueJson: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    updatedById: Mapped[str | None] = mapped_column(ForeignKey("User.id", ondelete="SET NULL"), nullable=True)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)


class Hashtag(Base):
    __tablename__ = "Hashtag"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    slug: Mapped[str] = mapped_column(String(60), unique=True, nullable=False)
    displayName: Mapped[str] = mapped_column(String(60), nullable=False)
    isOfficial: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false", nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="ACTIVE", server_default="ACTIVE", nullable=False)
    createdById: Mapped[str | None] = mapped_column(ForeignKey("User.id", ondelete="SET NULL"), nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    createdBy: Mapped["User | None"] = relationship(foreign_keys=[createdById])
    postHashtags: Mapped[list["PostHashtag"]] = relationship(back_populates="hashtag", cascade="all, delete-orphan")

    __table_args__ = (
        Index("Hashtag_isOfficial_status_idx", "isOfficial", "status"),
        Index("Hashtag_status_idx", "status"),
    )


class PostHashtag(Base):
    __tablename__ = "PostHashtag"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    postId: Mapped[str] = mapped_column(ForeignKey("Post.id", ondelete="CASCADE"), nullable=False)
    hashtagId: Mapped[str] = mapped_column(ForeignKey("Hashtag.id", ondelete="CASCADE"), nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    post: Mapped["Post"] = relationship(back_populates="postHashtags")
    hashtag: Mapped["Hashtag"] = relationship(back_populates="postHashtags")

    __table_args__ = (
        UniqueConstraint("postId", "hashtagId", name="PostHashtag_postId_hashtagId_key"),
        Index("PostHashtag_postId_idx", "postId"),
        Index("PostHashtag_hashtagId_idx", "hashtagId"),
    )


class PostView(Base):
    __tablename__ = "PostView"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    postId: Mapped[str] = mapped_column(ForeignKey("Post.id", ondelete="CASCADE"), nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    user: Mapped["User"] = relationship(foreign_keys=[userId])
    post: Mapped["Post"] = relationship(back_populates="views")

    __table_args__ = (
        UniqueConstraint("userId", "postId", name="PostView_userId_postId_key"),
        Index("PostView_userId_createdAt_idx", "userId", "createdAt"),
        Index("PostView_postId_idx", "postId"),
    )


class ModerationLog(Base):
    __tablename__ = "ModerationLog"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    contentId: Mapped[str] = mapped_column(String(64), nullable=False)
    contentType: Mapped[str] = mapped_column(String(24), nullable=False)  # "post" | "comment"
    authorId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    rawText: Mapped[str] = mapped_column(Text, nullable=False)
    mlScore: Mapped[float] = mapped_column(Float, default=0.0, server_default="0", nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False)  # "trie" | "ml" | "hybrid"
    matchedTerms: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    adminDecision: Mapped[str] = mapped_column(
        String(24), default="pending", server_default="pending", nullable=False
    )  # "pending" | "approved" | "removed_strike"
    finalLabel: Mapped[int | None] = mapped_column(Integer, nullable=True)  # None=pending, 0=approved, 1=removed
    reviewedBy: Mapped[str | None] = mapped_column(ForeignKey("User.id", ondelete="SET NULL"), nullable=True)
    reviewedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    author: Mapped["User"] = relationship(foreign_keys=[authorId])
    reviewer: Mapped["User | None"] = relationship(foreign_keys=[reviewedBy])

    __table_args__ = (
        Index("ModerationLog_contentId_contentType_idx", "contentId", "contentType"),
        Index("ModerationLog_authorId_adminDecision_idx", "authorId", "adminDecision"),
        Index("ModerationLog_adminDecision_mlScore_idx", "adminDecision", "mlScore"),
        Index("ModerationLog_createdAt_idx", "createdAt"),
    )


class StudyExperience(Base):
    __tablename__ = "StudyExperience"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    authorId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    category: Mapped[str] = mapped_column(String(40), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    topic: Mapped[str] = mapped_column(String(120), default="", server_default="", nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    isAnonymous: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false", nullable=False)
    moderationStatus: Mapped[ModerationStatus] = mapped_column(
        Enum(ModerationStatus, name="ModerationStatus"),
        default=ModerationStatus.PUBLISHED,
        nullable=False,
    )
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False
    )

    author: Mapped["User"] = relationship(foreign_keys=[authorId])
    likes: Mapped[list["StudyExperienceLike"]] = relationship(
        back_populates="experience", cascade="all, delete-orphan"
    )
    replies: Mapped[list["StudyExperienceReply"]] = relationship(
        back_populates="experience", cascade="all, delete-orphan"
    )

    __table_args__ = (
        Index("StudyExperience_mod_created_id_idx", "moderationStatus", "createdAt", "id"),
        Index("StudyExperience_cat_mod_created_idx", "category", "moderationStatus", "createdAt"),
        Index("StudyExperience_authorId_createdAt_idx", "authorId", "createdAt"),
    )


class StudyExperienceLike(Base):
    __tablename__ = "StudyExperienceLike"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    experienceId: Mapped[str] = mapped_column(
        ForeignKey("StudyExperience.id", ondelete="CASCADE"), nullable=False
    )
    userId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    experience: Mapped["StudyExperience"] = relationship(back_populates="likes")

    __table_args__ = (
        UniqueConstraint("experienceId", "userId", name="StudyExperienceLike_exp_user_key"),
        Index("StudyExperienceLike_experienceId_idx", "experienceId"),
    )


class StudyExperienceReply(Base):
    __tablename__ = "StudyExperienceReply"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    experienceId: Mapped[str] = mapped_column(
        ForeignKey("StudyExperience.id", ondelete="CASCADE"), nullable=False
    )
    authorId: Mapped[str] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    isAnonymous: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false", nullable=False)
    moderationStatus: Mapped[ModerationStatus] = mapped_column(
        Enum(ModerationStatus, name="ModerationStatus"),
        default=ModerationStatus.PUBLISHED,
        nullable=False,
    )
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    experience: Mapped["StudyExperience"] = relationship(back_populates="replies")
    author: Mapped["User"] = relationship(foreign_keys=[authorId])

    __table_args__ = (
        Index("StudyExperienceReply_exp_mod_created_idx", "experienceId", "moderationStatus", "createdAt"),
    )
