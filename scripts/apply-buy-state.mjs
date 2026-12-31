export function applyBuyState(html, salesOn) {
  let next = String(html);
  if (salesOn) {
    next = next.replace(/<p data-coming-soon(?: hidden)?>Coming soon<\/p>/g, '<p data-coming-soon hidden>Coming soon</p>');
    next = next.replace(
      /<form method="post" action="\/api\/checkout" class="paywall-form" data-buy(?: hidden)?>/g,
      '<form method="post" action="/api/checkout" class="paywall-form" data-buy>',
    );
    next = next.replace(
      /<button class="btn" type="submit"(?: disabled)?>Buy the four-guide bundle<\/button>/g,
      '<button class="btn" type="submit">Buy the four-guide bundle</button>',
    );
    next = next.replace(
      /<input type="checkbox" name="consent" value="yes" required(?: disabled)?>/g,
      '<input type="checkbox" name="consent" value="yes" required>',
    );
    return next;
  }
  next = next.replace(/<p data-coming-soon(?: hidden)?>Coming soon<\/p>/g, "<p data-coming-soon>Coming soon</p>");
  next = next.replace(
    /<form method="post" action="\/api\/checkout" class="paywall-form" data-buy(?: hidden)?>/g,
    '<form method="post" action="/api/checkout" class="paywall-form" data-buy>',
  );
  next = next.replace(
    /<button class="btn" type="submit"(?: disabled)?>Buy the four-guide bundle<\/button>/g,
    '<button class="btn" type="submit" disabled>Buy the four-guide bundle</button>',
  );
  next = next.replace(
    /<input type="checkbox" name="consent" value="yes" required(?: disabled)?>/g,
    '<input type="checkbox" name="consent" value="yes" required disabled>',
  );
  return next;
}

export function salesEnabledAtBuild() {
  return String(process.env.PAYWALL_SALES_ENABLED || "false").trim() === "true";
}
