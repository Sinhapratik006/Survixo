import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import BuyerOverview from '../components/BuyerOverview';

/** Balance for calling models, and shortcuts. The session gate in _app.js requires a signed-in user. */
export default function BuyerPage() {
  return (
    <div className="min-h-screen bg-canvas dark:bg-navy-950">
      <Navbar />
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <BuyerOverview />
      </main>
      <Footer />
    </div>
  );
}
