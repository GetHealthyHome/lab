import type { ReactNode } from "react";
import { Link } from "react-router-dom";

const SETUP: [string, ReactNode][] = [
  ["Add the tool here", <>On <Link to="/tools">Tools</Link>, with its photo and model number.</>],
  ["Tag it at the kiosk", "An instructor picks the tool on the kiosk and taps a sticker on the reader."],
  ["Add the person here", <>On <Link to="/people">Students &amp; Staff</Link>, as a student or an instructor.</>],
  ["Give them a PIN", "On the same page. Students get 4 digits. Staff choose their own 6."],
];
const DAILY: [string, ReactNode][] = [
  ["Student enters their PIN", "They choose Check out or Return on the kiosk first."],
  ["Taps each tool", "The tool's picture pops up, so they can see it's the right one. Then they tap Done."],
  ["You see it here", <>The <Link to="/dashboard">Dashboard</Link> shows what's out, who has it and when it's due.</>],
  ["It comes back", "They tap it in the same way, and the kiosk says where to put it."],
  ["Late or missing?", "It turns red on the Dashboard, and an email goes out if emails are on."],
  ["Nightly check", <>Someone walks the cage and signs off on the <Link to="/check">Nightly Check</Link>.</>],
];

const FAQ: [string, [string, ReactNode][]][] = [
  ["Adding things", [
    ["How do I add a student?", <ol>
      <li>Open <Link to="/people">Students &amp; Staff</Link> and click <b>Add a person</b>.</li>
      <li>Type their name, choose <b>Student</b> and save. Their ID is filled in for you.</li>
      <li>Click <b>Give a PIN</b> next to their name and write it down. It shows only once.</li>
      <li>Their PIN works at the kiosk in about 2 minutes.</li></ol>],
    ["How do I add an instructor?", <>The same way as a student, but choose Instructor. They click <b>Choose a PIN</b> to pick their own 6 digits, and they can open instructor mode at the kiosk. It doesn't let them into this website.</>],
    ["How do I let someone into this website?", <>An admin opens <Link to="/settings">Settings</Link>, finds <b>Who can open this app</b> and adds the email they use for the other Healthy Home apps. They need one of those logins first.</>],
    ["How do I add a tool?", <ol>
      <li>Open <Link to="/tools">Tools</Link> and click <b>Add a tool</b>.</li>
      <li>Fill in the name, brand, model and serial number. The asset number is filled in for you.</li>
      <li>Choose a photo, or paste a picture's web address, and save.</li>
      <li>Wait about 2 minutes, then tag it at the kiosk.</li></ol>],
    ["How do I get the tool list as a spreadsheet?", <>On <Link to="/tools">Tools</Link>, click <b>Export this list</b>. It saves the tools you're looking at, so search or filter first if you only want some. The file opens in Excel or Google Sheets.</>],
    ["How do I put a sticker on a tool?", <ol>
      <li>Stick it on a clean, flat spot. Metal can block a sticker unless it's the on-metal kind, so try it on the reader first.</li>
      <li>At the kiosk, open <b>Need help?</b>, then <b>Instructor login</b>, and enter your PIN.</li>
      <li>Tap <b>Tag new tools</b> and pick the tool.</li>
      <li>Hold the sticker flat on the reader until the kiosk says it's linked.</li></ol>],
  ]],
  ["Fixing things", [
    ["Someone forgot their PIN", <>On <Link to="/people">Students &amp; Staff</Link>, click <b>New PIN</b> next to their name. Staff click <b>Change PIN</b> and choose a new one. The old one stops working, and the new one works in about 2 minutes. An instructor can also do it at the kiosk with <b>Give a PIN</b>. To help them right away, use <b>Start for a student</b> instead.</>],
    ["The keypad is locked", "Five wrong PINs in a row lock it for one minute. Wait for the countdown, then try again."],
    ["A sticker fell off or won't read", <>At the kiosk, an instructor opens <b>Tool photos &amp; stickers</b>, picks the tool, taps <b>Link NFC sticker</b> and taps a new one. The new sticker replaces the old one.</>],
    ["A tool came back but still shows as out", <>It wasn't tapped in. On the <Link to="/dashboard">Dashboard</Link>, find it under <b>Out now</b> and click <b>It's back</b>.</>],
    ["Someone needs a tool for longer", <>Click <b>Extend</b> next to it on the <Link to="/dashboard">Dashboard</Link>, or use <b>Loans &amp; due times</b> at the kiosk.</>],
    ["The kiosk won't let a student check out", <>They probably have an overdue tool. Get it back or extend it. An instructor can also start the checkout for them. The rule itself is in <Link to="/settings">Settings</Link>.</>],
    ["A tool is damaged", <>At the kiosk, tap <b>Need help?</b>, then <b>Damaged tool</b>. <b>Needs inspection</b> and <b>Safety hazard</b> lock the tool. Once it's fixed, click <b>Safe to use again</b> on the <Link to="/dashboard">Dashboard</Link>, or <b>Retire it</b>.</>],
    ["Who was really at the kiosk?", <>The kiosk camera takes a photo at each checkout and return. Open <Link to="/history">History</Link> and click the small photo on the right to see it full size.</>],
    ["A tool is lost or worn out", <>Open it on <Link to="/tools">Tools</Link>, tick <b>Retired</b> and save. Its history stays.</>],
    ["A picture is wrong or missing", <>Open the tool on <Link to="/tools">Tools</Link>, choose a new photo and save. New pictures from a web address can take a while to copy.</>],
    ["The Dashboard says the kiosk hasn't checked in", "Check that it has power and the building's Wi-Fi is working. The kiosk keeps working without internet, saves every checkout and sends them when it's back online."],
    ["The kiosk screen is frozen or black", "Wait two minutes, because it restarts itself if it freezes. If it's still stuck, unplug it, count to ten and plug it back in. It takes a minute or two to start."],
  ]],
  ["Settings and emails", [
    ["How do I turn the emails on?", <>An admin opens <Link to="/settings">Settings</Link>, fills in who gets them under <b>Emails</b> and sets <b>Send emails</b> to <b>On</b>. Overdue and missing tools are emailed within a few minutes, and the nightly email goes out every day a tool was used. Its subject says All tools returned or Tool missing, and it repeats each night until a missing tool is back.</>],
    ["How do I change when tools are due?", <>In <Link to="/settings">Settings</Link>, under <b>Borrowing</b>. A tool is due after the hours set there or when the lab closes, whichever comes first.</>],
    ["When do I need a new kiosk key?", "Only when the kiosk is set up again from scratch. Making a new key disconnects the kiosk until the new key is typed into it."],
  ]],
];

const Flow = ({ title, steps }: { title: string; steps: [string, ReactNode][] }) => (
  <section className="stack tight" aria-label={title}>
    <h2>{title}</h2>
    <ol className="flow">{steps.map(([name, text], i) => <li key={name} className="card"><span className="num" aria-hidden="true">{i + 1}</span><b>{name}</b><span className="muted">{text}</span></li>)}</ol>
  </section>);

export default function HelpPage() {
  return (
    <div className="stack help">
      <div><h1>How it works</h1><p className="muted">This website is the office. The kiosk is the front counter. They keep each other up to date.</p></div>
      <Flow title="Getting set up" steps={SETUP} />
      <Flow title="Every day" steps={DAILY} />
      {FAQ.map(([group, items]) => (
        <section key={group} className="stack tight" aria-label={group}>
          <h2>{group}</h2>
          <div>{items.map(([q, a]) => <details key={q}><summary>{q}</summary><div className="answer">{a}</div></details>)}</div>
        </section>))}
    </div>
  );
}
