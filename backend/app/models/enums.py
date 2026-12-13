import enum


class UserRole(str, enum.Enum):
    STUDENT = "STUDENT"
    COMMUNITY_MODERATOR = "COMMUNITY_MODERATOR"
    MODERATOR = "MODERATOR"
    ADMIN = "ADMIN"
    SUPER_ADMIN = "SUPER_ADMIN"


class ModerationStatus(str, enum.Enum):
    PUBLISHED = "PUBLISHED"
    PENDING_REVIEW = "PENDING_REVIEW"
    REMOVED = "REMOVED"


class CommunityCategory(str, enum.Enum):
    DEPARTMENT = "DEPARTMENT"
    HOSTEL = "HOSTEL"
    CLUB = "CLUB"
    INTEREST = "INTEREST"


class KeywordSeverity(str, enum.Enum):
    LOW = "LOW"
    MEDIUM = "MEDIUM"
    HIGH = "HIGH"


class ReportStatus(str, enum.Enum):
    PENDING = "PENDING"
    REVIEWED = "REVIEWED"
    RESOLVED = "RESOLVED"
    ESCALATED = "ESCALATED"
    DISMISSED = "DISMISSED"


class MediaStatus(str, enum.Enum):
    PENDING_UPLOAD = "PENDING_UPLOAD"
    VERIFIED = "VERIFIED"
    DELETED = "DELETED"


class VideoStatus(str, enum.Enum):
    PENDING_UPLOAD = "PENDING_UPLOAD"
    PROCESSING = "PROCESSING"
    READY = "READY"
    FAILED = "FAILED"
    DELETED = "DELETED"
