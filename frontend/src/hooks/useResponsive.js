import { useEffect, useState } from "react";

function getScreen() {
  return {
    isMobile: window.innerWidth < 768,
    isDesktop: window.innerWidth >= 768,
  };
}

export default function useResponsive() {
  const [screen, setScreen] = useState(getScreen);

  useEffect(() => {
    const onResize = () => setScreen(getScreen());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return screen;
}
