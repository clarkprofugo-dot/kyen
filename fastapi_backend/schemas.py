from typing import List, Literal, Optional
from pydantic import BaseModel, Field


class ConversationCreate(BaseModel):
    title: str = "New Session"
    language: Literal["auto", "en", "fil", "taglish"] = "auto"


class ChatRequest(BaseModel):
    conversationId: str
    message: str
    enableWebSearch: bool = True
    language: Optional[Literal["auto", "en", "fil", "taglish"]] = None
    attachmentIds: List[str] = Field(default_factory=list)


class NoteCreate(BaseModel):
    title: str
    content: str
    category: str = "General"
    pinned: bool = False


class MemoryCreate(BaseModel):
    key: str
    value: str
    category: str = "Preference"


class TaskCreate(BaseModel):
    title: str
    description: str = ""
    priority: Literal["low", "medium", "high"] = "medium"
    due_at: Optional[str] = None
    reminder_at: Optional[str] = None


class CalcRequest(BaseModel):
    expression: str


class SocialDraftCreate(BaseModel):
    platform: Literal["youtube", "facebook"]
    action_type: Literal["video_metadata", "post", "scheduled_post"] = "post"
    title: str = ""
    body: str
    tags: str = ""
    scheduled_for: Optional[str] = None
