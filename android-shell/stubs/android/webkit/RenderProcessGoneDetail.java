package android.webkit;

/** Compile-time stand-in for the Android 8+ class (the build's platform jar is API 23). Not packaged. */
public abstract class RenderProcessGoneDetail {
    public abstract boolean didCrash();
    public abstract int rendererPriorityAtExit();
}
