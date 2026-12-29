import { userAvatar } from "../utils/song";

export default function UserAvatar({ user, className = "" }) {
  const name = user?.name || user?.username || "Listener";
  const src = userAvatar(user);

  return (
    <span className={`avatar-media${className ? ` ${className}` : ""}`} aria-hidden="true">
      {src ? <img src={src} alt="" /> : name.charAt(0).toUpperCase() || "U"}
    </span>
  );
}
