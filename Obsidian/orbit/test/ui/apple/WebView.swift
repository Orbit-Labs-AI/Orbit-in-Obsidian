import AppKit
import WebKit

@main
@MainActor
struct WebView {
    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        Task {
            do {
                try await run()
                exit(0)
            } catch {
                FileHandle.standardError.write(Data("\(error)\n".utf8))
                exit(1)
            }
        }
        app.run()
    }

    static func run() async throws {
        let args = CommandLine.arguments
        let url = URL(string: args[1])!
        let output = URL(fileURLWithPath: args[2], isDirectory: true)
        let script = """
        if (window.appleFixtureFailure) return {errors: window.appleFixtureFailure};
        const test = import(location.origin + '/test/ui/apple/inspect.js').then(m => m.check(row, page));
        const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout: " + document.body.innerText.slice(0, 120))), 9000));
        return await Promise.race([test, timeout]).catch(e => {
          window.appleFixtureFailure = [String(e), String(e.stack), ...window.appleErrors];
          return {errors: window.appleFixtureFailure};
        });
        """
        let rows = try JSONSerialization.jsonObject(with: Data(args[3].utf8)) as! [[String: Any]]
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        if #available(macOS 14.0, *) { config.preferences.inactiveSchedulingPolicy = .none }
        config.userContentController.addUserScript(WKUserScript(source: """
        window.appleErrors = [];
        const media = matchMedia.bind(window);
        window.appleHover = media("(hover: hover)").matches;
        window.matchMedia = query => media(query === "(hover: none)" ? "all" : query === "(hover: hover)" ? "not all" : query);
        addEventListener("error", e => appleErrors.push(e.message + " " + e.filename + ":" + e.lineno));
        addEventListener("unhandledrejection", e => appleErrors.push(String(e.reason)));
        """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 375, height: 812), configuration: config)
        let window = NSWindow(contentRect: view.frame, styleMask: .borderless, backing: .buffered, defer: false)
        window.contentView = view
        guard let screen = NSScreen.main else { throw CocoaError(.featureUnsupported) }
        window.hasShadow = false
        window.ignoresMouseEvents = true
        window.setFrameOrigin(NSPoint(x: screen.visibleFrame.maxX - 2, y: screen.visibleFrame.minY))
        window.orderFrontRegardless()
        defer { view.stopLoading(); window.orderOut(nil) }
        let pages = try JSONSerialization.jsonObject(with: Data(args[4].utf8)) as! [String: String]
        for (page, pathName) in pages.sorted(by: { $0.key < $1.key }) {
            let address = URL(string: pathName, relativeTo: url)!.absoluteURL
            let log = output.appendingPathComponent("progress.txt")
            try "loading \(page)".write(to: log, atomically: true, encoding: .utf8)
            view.load(URLRequest(url: address))
            for _ in 0..<300 {
                if view.url == address && !view.isLoading { break }
                try await Task.sleep(for: .milliseconds(50))
            }
            guard view.url == address && !view.isLoading else { throw URLError(.timedOut) }
            for row in rows {
                let width = row["width"] as! Int
                let height = row["height"] as! Int
                let theme = row["theme"] as! String
                let name = "\(page)-\(width)-\(theme)"
                window.setFrame(NSRect(x: screen.visibleFrame.maxX - 2, y: screen.visibleFrame.minY, width: CGFloat(width), height: CGFloat(height)), display: true)
                window.appearance = NSAppearance(named: theme == "dark" ? .darkAqua : .aqua)
                let path = output.appendingPathComponent(name)
                try name.write(to: log, atomically: true, encoding: .utf8)
                let result: Any
                do {
                    result = try await view.callAsyncJavaScript(script, arguments: ["row": row, "page": page], in: nil, contentWorld: .page) as Any
                } catch {
                    result = ["errors": [String(describing: error as NSError)]]
                }
                let data = try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
                try data.write(to: path.appendingPathExtension("json"))
                let image = try await view.takeSnapshot(configuration: nil)
                guard let bytes = image.tiffRepresentation, let png = NSBitmapImageRep(data: bytes)?.representation(using: .png, properties: [:]) else { throw CocoaError(.fileWriteUnknown) }
                try png.write(to: path.appendingPathExtension("png"))
                print("\(name) \(page)")
            }
        }
    }
}
