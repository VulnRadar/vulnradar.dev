import React from "react";

export function Greeting({ user }) {
  return (
    <section>
      <h2
        dangerouslySetInnerHTML={{ __html: "Hello, <b>" + user.name + "</b>" }}
      />
      <div dangerouslySetInnerHTML={{ __html: `<p>${user.bio}</p>` }} />
    </section>
  );
}
