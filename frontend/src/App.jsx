import ErrorBoundary from "./components/ErrorBoundary";
import Header from "./components/Header";
import Sidebar from "./components/Sidebar";
import BottomNav from "./components/BottomNav";
import DesktopTopBar from "./components/DesktopTopBar";
import MiniPlayer from "./components/MiniPlayer";
import DesktopPlayerBar from "./components/DesktopPlayerBar";
import NowPlaying from "./components/NowPlaying";
import NowSidebar from "./components/NowSidebar";
import ToastStack from "./components/Toast";
import ConfirmDialog from "./components/ConfirmDialog";
import AddToPlaylistSheet from "./components/AddToPlaylistSheet";
import AppProvider from "./state/AppProvider";
import PlayerProvider from "./state/PlayerProvider";
import { useApp } from "./hooks/useApp";
import { usePlayer } from "./hooks/usePlayer";
import Splash from "./screens/Splash";
import AuthScreen from "./screens/AuthScreen";
import HomeScreen from "./screens/HomeScreen";
import SearchScreen from "./screens/SearchScreen";
import LibraryScreen from "./screens/LibraryScreen";
import LikedSongsScreen from "./screens/LikedSongsScreen";
import PlaylistScreen from "./screens/PlaylistScreen";
import PlaylistsScreen from "./screens/PlaylistsScreen";
import MoodMixScreen from "./screens/MoodMixScreen";
import ChatScreen from "./screens/ChatScreen";
import InsightsScreen from "./screens/InsightsScreen";
import ArtistScreen from "./screens/ArtistScreen";
import ProfileScreen from "./screens/ProfileScreen";
import AdminScreen from "./screens/AdminScreen";
import NotificationsScreen from "./screens/NotificationsScreen";

function ActiveScreen() {
  const { activePage, selectedPlaylistId, profileOpen, currentUser } = useApp();

  if (profileOpen) return <ProfileScreen />;

  switch (activePage) {
    case "search": return <SearchScreen />;
    case "library": return <LibraryScreen />;
    case "liked": return <LikedSongsScreen />;
    case "playlists": return <PlaylistsScreen />;
    case "playlist": return <PlaylistScreen playlistId={selectedPlaylistId} />;
    case "mood-mix": return <MoodMixScreen />;
    case "chat": return <ChatScreen />;
    case "insights":
    case "dna":
    case "analytics": return <InsightsScreen />;
    case "artist": return <ArtistScreen />;
    case "admin": return currentUser?.is_admin ? <AdminScreen /> : <HomeScreen />;
    case "notifications": return <NotificationsScreen />;
    default: return <HomeScreen />;
  }
}

function ShellContent() {
  const { currentSong } = usePlayer();
  const { activePage, profileOpen, nowPlayingOpen } = useApp();
  const isChat = activePage === "chat" && !profileOpen;
  const isYouTube = currentSong?.source === "youtube" || currentSong?.stream_type === "embed";

  return (
    <div className="app-shell">
      <Sidebar />
      <div className="main-column">
        <Header />
        <DesktopTopBar />
        <main className={`screen-scroll${currentSong ? "" : " no-player"}${isChat ? " chat-scroll" : ""}${nowPlayingOpen ? " player-open" : ""}`}>
          <div className="screen-inner"><ActiveScreen /></div>
        </main>
      </div>
      <NowSidebar />
      <BottomNav />
      <MiniPlayer />
      <DesktopPlayerBar />
      <NowPlaying />
      <div
        id="yt-dock-slot"
        className={`yt-dock-slot${isYouTube ? " active" : ""}${nowPlayingOpen ? " in-now-playing" : ""}`}
        aria-label="YouTube video player"
      />
      <ToastStack />
      <ConfirmDialog />
      <AddToPlaylistSheet />
    </div>
  );
}

function Shell() {
  const { booting, isAuthed, recordRecentlyPlayed } = useApp();

  if (booting) return <Splash />;
  if (!isAuthed) return <AuthScreen />;

  return (
    <PlayerProvider onTrackPlayed={recordRecentlyPlayed}>
      <ShellContent />
    </PlayerProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <Shell />
      </AppProvider>
    </ErrorBoundary>
  );
}
