from datetime import datetime
from typing import Any, Dict, List, Literal, Optional, Union

from pydantic import BaseModel, EmailStr, Field


# ─── Auth ────────────────────────────────────────────────────────────────────

class SignupRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    email: EmailStr
    password: str = Field(..., min_length=6, max_length=128)
    preferred_languages: List[str] = Field(default_factory=list, max_length=20)
    privacy_consent: Optional[bool] = None
    activity_consent: Optional[bool] = None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1, max_length=128)


class UserPublic(BaseModel):
    id: str
    name: str
    email: EmailStr
    phone: Optional[str] = None
    avatar_url: Optional[str] = None
    is_admin: bool = False
    role: str = "user"
    suspended: bool = False
    privacy_consent: bool = False
    activity_consent: bool = True
    promo_opt_out: bool = False
    preferred_languages: List[str] = []
    created_at: datetime


class UpdateProfileRequest(BaseModel):
    name: Optional[str] = Field(None, min_length=2, max_length=80)
    email: Optional[EmailStr] = None
    phone: Optional[str] = Field(None, max_length=32)
    avatar_url: Optional[str] = Field(None, max_length=2_000_000)
    preferred_languages: Optional[List[str]] = Field(None, max_length=20)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserPublic


# ─── Admin ───────────────────────────────────────────────────────────────────

class AdminOverview(BaseModel):
    total_users: int = 0
    active_users: int = 0
    admin_users: int = 0
    new_users_7d: int = 0
    new_users_30d: int = 0
    total_logins: int = 0
    logins_today: int = 0
    logins_7d: int = 0
    total_playlists: int = 0
    total_liked_songs: int = 0
    total_chat_messages: int = 0
    total_interactions: int = 0
    total_plays: int = 0
    listening_hours: float = 0.0
    total_mood_sessions: int = 0
    total_taste_profiles: int = 0
    top_songs: List[dict[str, Any]] = []
    top_artists: List[dict[str, Any]] = []
    top_searches: List[dict[str, Any]] = []
    signup_trend: List[dict[str, Any]] = []
    login_trend: List[dict[str, Any]] = []
    listening_trend: List[dict[str, Any]] = []


class AdminUserOut(BaseModel):
    id: str
    name: str
    email: EmailStr
    phone: Optional[str] = None
    is_admin: bool = False
    role: str = "user"
    suspended: bool = False
    created_at: datetime
    last_login_at: Optional[datetime] = None
    last_active_at: Optional[datetime] = None
    active: bool = False
    login_count: int = 0
    playlists_count: int = 0
    liked_songs_count: int = 0
    chat_messages_count: int = 0
    play_count: int = 0
    listening_seconds: float = 0.0


class AdminLoginOut(BaseModel):
    id: str
    user_id: str = ""
    name: str = ""
    email: str = ""
    event: str = "login"
    ip: Optional[str] = None
    at: Optional[datetime] = None


class AdminLoginsResponse(BaseModel):
    total: int = 0
    logins_today: int = 0
    logins_7d: int = 0
    items: List[AdminLoginOut] = []


class AdminUsersResponse(BaseModel):
    total: int
    limit: int
    offset: int
    users: List[AdminUserOut] = []


class MusicSourceToggleRequest(BaseModel):
    enabled: bool


class SearchRuleRequest(BaseModel):
    kind: Literal["pin", "block_track", "block_label"]
    query: Optional[str] = Field(None, max_length=120)
    song_id: Optional[str] = Field(None, max_length=200)
    title: Optional[str] = Field(None, max_length=200)
    artist: Optional[str] = Field(None, max_length=200)
    label: Optional[str] = Field(None, max_length=200)
    note: Optional[str] = Field(None, max_length=300)


class SongMetadataUpdateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    artist: str = Field("", max_length=200)
    mood: Optional[str] = Field(None, max_length=40)
    tempo: Optional[int] = Field(None, ge=40, le=220)
    language: Optional[str] = Field(None, max_length=60)
    genre: Optional[str] = Field(None, max_length=80)


class AdminUserUpdateRequest(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=80)
    email: Optional[EmailStr] = None
    phone: Optional[str] = Field(None, max_length=32)
    role: Optional[str] = None
    suspended: Optional[bool] = None


class AdminInviteRequest(BaseModel):
    name: Optional[str] = Field(None, max_length=80)
    email: EmailStr
    role: str = "user"


class AdminNotificationPreviewRequest(BaseModel):
    target_type: Literal["user", "role", "segment", "all"] = "all"
    target_value: Optional[str] = None
    promo: bool = False


class AdminNotificationSendRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    body: str = Field("", max_length=2000)
    type: str = Field("info", max_length=32)
    link: Optional[str] = Field(None, max_length=500)
    promo: bool = False
    target_type: Literal["user", "role", "segment", "all"] = "all"
    target_value: Optional[str] = None
    scheduled_for: Optional[str] = None


class NotificationOut(BaseModel):
    id: str
    title: str
    body: str = ""
    type: str = "info"
    link: Optional[str] = None
    promo: bool = False
    read: bool = False
    read_at: Optional[datetime] = None
    created_at: datetime


class NotificationsResponse(BaseModel):
    items: List[NotificationOut] = []
    total: int = 0
    unread_count: int = 0


class NotificationPreferencesRequest(BaseModel):
    promo_opt_out: bool = False


class ContentSongRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    artist: str = Field(..., min_length=1, max_length=200)
    album: Optional[str] = Field(None, max_length=200)
    audio_url: Optional[str] = Field(None, max_length=2000)
    image_url: Optional[str] = Field(None, max_length=2000)
    duration_seconds: Optional[int] = Field(None, ge=0, le=86400)
    genre: Optional[str] = Field(None, max_length=80)
    language: Optional[str] = Field(None, max_length=80)
    mood_tag: Optional[str] = Field(None, max_length=80)
    active: bool = True


class ContentArtistRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=160)
    about: Optional[str] = Field(None, max_length=2000)
    image_url: Optional[str] = Field(None, max_length=2000)
    active: bool = True


class ContentCategoryRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    description: Optional[str] = Field(None, max_length=300)
    icon: Optional[str] = Field(None, max_length=40)
    order: int = 0
    active: bool = True


class ContentSettingsRequest(BaseModel):
    tabs: Optional[List[dict[str, Any]]] = None
    featured: Optional[List[dict[str, Any]]] = None


class ReportCreateRequest(BaseModel):
    song_id: Optional[str] = Field(None, max_length=200)
    reason: str = Field(..., min_length=1, max_length=120)
    details: Optional[str] = Field(None, max_length=1000)


class ReportUpdateRequest(BaseModel):
    status: Literal["open", "reviewing", "resolved", "dismissed"]
    note: Optional[str] = Field(None, max_length=1000)


# ─── Chat ────────────────────────────────────────────────────────────────────

class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)


# ─── Music / Songs ───────────────────────────────────────────────────────────

class SongOut(BaseModel):
    """
    Unified song model supporting high-resolution audio streams and artwork.
    Surfaces canonical names and aliases for frontend compatibility.
    """
    id: str
    title: str
    artist: str
    album: Optional[str] = ""
    composer: Optional[str] = None
    film: Optional[str] = None
    actors: List[str] = []
    year: Optional[str] = None
    duration: Optional[str] = None
    duration_seconds: Optional[int] = None
    genre: Optional[str] = None
    language: Optional[str] = None
    mood_tag: Optional[str] = None
    tempo: Optional[int] = None
    tags: List[str] = []
    source: Optional[str] = "saavn"
    license: Optional[str] = None
    attribution: Optional[str] = None
    stream_type: Optional[str] = "audio"
    category: Optional[str] = None
    label: Optional[str] = None
    is_official: Optional[bool] = None
    is_variant: Optional[bool] = None
    variant_kind: Optional[str] = None
    user_plays: Optional[int] = 0
    is_preview: Optional[bool] = False
    score: Optional[float] = 0.0
    recommendation_reason: Optional[str] = None
    score_components: Optional[Dict[str, float]] = None

    # Primary stream & artwork fields
    audio_url: Optional[str] = ""
    image: Optional[str] = ""

    # Legacy/alias names for frontend compatibility
    audiodownload: Optional[str] = ""
    image_url: Optional[str] = None
    preview_url: Optional[str] = None
    external_url: Optional[str] = None


class ChatMessageResponse(BaseModel):
    reply: str
    mood: str
    confidence: float
    reason: str
    recommended_tags: List[str] = []
    recommendation_reason: str = ""
    songs: List[SongOut] = []
    timestamp: datetime


class ChatHistoryItem(BaseModel):
    id: str
    role: str
    message: str
    mood: Optional[str] = None
    timestamp: datetime


# ─── AI / Mood ───────────────────────────────────────────────────────────────

class MoodAnalysisRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=1000)


class MoodAnalysisResponse(BaseModel):
    mood: str
    confidence: float
    reason: str
    recommended_tags: List[str] = []
    method: str = "gemini"


# ─── Interactions ────────────────────────────────────────────────────────────

class InteractionRequest(BaseModel):
    event_type: str
    song_id: Optional[str] = None
    song_title: Optional[str] = None
    artist: Optional[str] = None
    genre: Optional[str] = None
    mood: Optional[str] = None


class SongFeedbackRequest(BaseModel):
    feedback: Literal["like", "dislike", "skip"]
    song_id: str
    song_title: Optional[str] = None
    artist: Optional[str] = None
    genre: Optional[str] = None
    mood: Optional[str] = None


class ExtendedInteractionRequest(BaseModel):
    event_type: str
    song_id: Optional[str] = None
    song_title: Optional[str] = None
    artist: Optional[str] = None
    genre: Optional[str] = None
    language: Optional[str] = None
    mood: Optional[str] = None
    tags: Optional[List[str]] = None
    completion_rate: Optional[float] = None   # 0.0 to 1.0
    listen_time_seconds: Optional[int] = None
    session_id: Optional[str] = None
    search_query: Optional[str] = None
    image_url: Optional[str] = None
    audio_url: Optional[str] = None
    duration_seconds: Optional[int] = None
    album: Optional[str] = None


# ─── Playlists ───────────────────────────────────────────────────────────────

class CreatePlaylistRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)


class UpdatePlaylistRequest(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=80)
    description: Optional[str] = Field(None, max_length=240)
    image_url: Optional[str] = Field(None, max_length=2_000_000)


class AddSongToPlaylistRequest(BaseModel):
    song_id: str
    title: str
    artist: str
    genre: Optional[str] = None
    language: Optional[str] = None
    mood_tag: Optional[str] = None
    image_url: Optional[str] = None
    preview_url: Optional[str] = None
    duration: Optional[Union[str, int]] = None


class PlaylistOut(BaseModel):
    id: str
    name: str
    description: Optional[str] = None
    image_url: Optional[str] = None
    songs: List[dict[str, Any]] = []
    song_count: int = 0
    created_at: datetime
    is_default: bool = False
    system_key: Optional[str] = None
    icon: Optional[str] = None
    updated_at: Optional[datetime] = None


# ─── Library (liked songs, artist profiles) ──────────────────────────────────

class LovedSongRequest(BaseModel):
    song_id: str = Field(..., min_length=1, max_length=200)
    title: Optional[str] = None
    artist: Optional[str] = None
    album: Optional[str] = None
    genre: Optional[str] = None
    language: Optional[str] = None
    mood_tag: Optional[str] = None
    image_url: Optional[str] = None
    preview_url: Optional[str] = None
    duration: Optional[Union[str, int]] = None


class ArtistProfileRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    about: Optional[str] = Field(None, max_length=600)
    image_url: Optional[str] = Field(None, max_length=2_000_000)


# ─── Dashboard ───────────────────────────────────────────────────────────────

class DashboardStats(BaseModel):
    total_chats: int = 0
    songs_recommended: int = 0
    liked_songs: int = 0
    skipped_songs: int = 0
    playlists_count: int = 0
    total_songs_played: int = 0
    total_listening_minutes: float = 0.0
    unique_artists: int = 0
    unique_genres: int = 0
    unique_languages: int = 0
    favorite_language: Optional[str] = None
    streak_days: int = 0
    most_common_mood: Optional[str] = None
    favorite_genre: Optional[str] = None
    favorite_artist: Optional[str] = None


class MoodHistoryPoint(BaseModel):
    date: str
    mood: str
    count: int


class UserInsights(BaseModel):
    most_common_mood: Optional[str] = None
    favorite_genre: Optional[str] = None
    favorite_artist: Optional[str] = None
    music_dna: str = "Discovering"
    insight: str = "LyriBotix is still learning your music taste."
    total_likes: int = 0
    total_skips: int = 0
    top_moods: List[dict[str, Any]] = []
    top_genres: List[dict[str, Any]] = []
    top_artists: List[dict[str, Any]] = []
    top_languages: List[dict[str, Any]] = []
    favorite_language: Optional[str] = None
    total_positive_events: int = 0
    has_enough_data: bool = False


# ─── ML / Music DNA ──────────────────────────────────────────────────────────

class DNADimension(BaseModel):
    key: str
    label: str
    description: Optional[str] = None
    score: float
    has_data: bool = True
    sample_size: int = 0


class MusicDNAOut(BaseModel):
    user_id: str
    dominant_trait: str = "Discovering"
    dominant_score: float = 0.0
    dna_display: List[DNADimension] = []
    top_genres: List[str] = []
    top_artists: List[str] = []
    total_interactions: int = 0
    mood_sessions: int = 0
    message: Optional[str] = None


class MoodCorrelationOut(BaseModel):
    mood: str
    is_reliable: bool = False
    total_samples: int = 0
    preferred_genres: List[dict] = []
    preferred_tags: List[dict] = []
    avoided_genres: List[str] = []
    insight: str = ""


# ─── Taste Profile ───────────────────────────────────────────────────────────

class TasteProfileOut(BaseModel):
    """User's dynamically learned taste profile."""
    user_id: str
    genre_affinity: Dict[str, float] = {}
    artist_affinity: Dict[str, float] = {}
    tag_affinity: Dict[str, float] = {}
    top_genres: List[dict] = []
    top_artists: List[dict] = []
    disliked_genres: List[str] = []
    favorite_genre_names: List[str] = []
    favorite_artist_names: List[str] = []


class ChatInterestsOut(BaseModel):
    """Extracted interests from chat history analysis."""
    has_data: bool = False
    total_messages_analyzed: int = 0
    recurring_genres: List[dict] = []
    recurring_activities: List[dict] = []
    recurring_languages: List[dict] = []
    mood_distribution: List[dict] = []


class SearchPatternsOut(BaseModel):
    """Patterns from user search history."""
    has_data: bool = False
    total_searches: int = 0
    top_search_terms: List[dict] = []
    recent_queries: List[str] = []


# ─── Privacy and auth completion ─────────────────────────────────────────────

class ConsentUpdateRequest(BaseModel):
    activity_consent: Optional[bool] = None
    promo_opt_out: Optional[bool] = None


class DeleteAccountRequest(BaseModel):
    password: str = Field(..., min_length=1, max_length=128)


class AcceptInviteRequest(BaseModel):
    token: str = Field(..., min_length=10, max_length=300)
    password: str = Field(..., min_length=6, max_length=128)


class RequestPasswordResetRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str = Field(..., min_length=10, max_length=300)
    password: str = Field(..., min_length=6, max_length=128)