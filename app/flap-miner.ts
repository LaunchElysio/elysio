import { mineFlapSalt } from "@/lib/flap-abi";
self.onmessage = async ({ data }) => {
  try {
    const salt = await mineFlapSalt(data.project, data.creator, data.mode);
    self.postMessage({ salt });
  } catch {
    self.postMessage({
      error: "The Flap address could not be calculated. Prepare the launch again.",
    });
  }
};
