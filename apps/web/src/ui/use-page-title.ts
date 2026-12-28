import { useEffect } from "react";

/** The name of the page in the tab, which a screen reader says first. */
export function usePageTitle(name: string) {
  useEffect(() => {
    document.title = `${name} - Picassio`;
    return () => {
      document.title = "Picassio";
    };
  }, [name]);
}
