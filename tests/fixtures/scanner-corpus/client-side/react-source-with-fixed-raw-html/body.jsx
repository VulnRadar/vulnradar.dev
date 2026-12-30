import React from "react";
import DOMPurify from "dompurify";

const fade = 200;

export function Head({ post }) {
  return (
    <head>
      <script
        dangerouslySetInnerHTML={{
          __html: `try{if(localStorage.theme==="dark")document.documentElement.classList.add("dark")}catch(e){}`,
        }}
      />
      <style
        dangerouslySetInnerHTML={{
          __html: `body { margin: 0 } main { transition: opacity 1s }`,
        }}
      />
      <article
        dangerouslySetInnerHTML={{
          __html: DOMPurify.sanitize("<p>" + post.body + "</p>"),
        }}
      />
    </head>
  );
}
