import { useLocation } from "react-router-dom";
import { useEffect } from "react";

const NotFound = () => {
  const location = useLocation();

  useEffect(() => {
    console.error("404 Error: User attempted to access non-existent route:", location.pathname);
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-ocean">
      <div className="panel px-10 py-8 text-center">
        <h1 className="mb-2 text-5xl font-bold">404</h1>
        <p className="mb-6 text-muted-foreground">This page doesn&apos;t exist.</p>
        <a href="/" className="font-medium text-primary underline-offset-4 hover:underline">
          Back to the optimizer
        </a>
      </div>
    </div>
  );
};

export default NotFound;
