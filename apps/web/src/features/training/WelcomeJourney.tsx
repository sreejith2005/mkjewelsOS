import { Journey, type JourneySlide } from "./Journey";
import { markWelcomeSeen } from "./journeySeen";

const SLIDES: readonly JourneySlide[] = [
  { key: "welcome", picture: "welcome", title: "Welcome to JewelOS", text: "Your tasks, clients, calls and attendance in one app." },
  { key: "sign_in", picture: "sign_in", title: "Sign in", text: "Your Super Admin gives you a username and a password.", points: ["Type your username or work email", "Type your password; the eye shows what you typed", "Press Sign in"] },
  { key: "after", picture: "home", title: "Then a short tour", text: "After you sign in, JewelOS shows the sections made for your role, each with a video." },
];

/** Before the first sign-in on a new installation. */
export function WelcomeJourney({ onDone }: Readonly<{ onDone: () => void }>) {
  return <Journey label="Welcome" lastLabel="Sign in" onClose={() => { markWelcomeSeen(); onDone(); }} slides={SLIDES} />;
}
