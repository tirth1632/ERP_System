import { useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Film,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { companyConfig } from '@/config/companyConfig';
import { siteImages } from '@/data/media';
import { Reveal } from '@/components/common/Reveal';
import { SectionHeader } from '@/components/common/SectionHeader';
import { cn } from '@/utils/cn';

export const INSTAGRAM_VIDEO_PATH = '/media/joyous-industries-instagram-showcase.mp4';
export const INSTAGRAM_POSTER_PATH = '/media/joyous-industries-instagram-poster.jpg';

interface VideoChapter {
  id: string;
  label: string;
  time: number;
  range: string;
}

const VIDEO_CHAPTERS: VideoChapter[] = [
  { id: 'brand', label: '01 · Brand Intro', time: 1.8, range: '0:00 – 0:04' },
  { id: 'joyo-fix', label: '02 · JOYO FIX', time: 5.2, range: '0:04 – 0:09' },
  { id: 'joyo-shield', label: '03 · JOYO SHIELD', time: 10.2, range: '0:09 – 0:14' },
  { id: 'joyo-epox', label: '04 · JOYO EPOX', time: 15.2, range: '0:14 – 0:19' },
  { id: 'plant-web', label: '05 · Plant & Web', time: 20.2, range: '0:19 – 0:23' },
  { id: 'contact', label: '06 · Contact CTA', time: 24.4, range: '0:23 – 0:28' },
];

interface BrandVideoShowcaseProps {
  compact?: boolean;
}

export function BrandVideoShowcase({ compact = false }: BrandVideoShowcaseProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [activeChapter, setActiveChapter] = useState<string>('brand');

  const syncChapterFromTime = (currentTime: number) => {
    if (currentTime < 4.0) setActiveChapter('brand');
    else if (currentTime < 9.0) setActiveChapter('joyo-fix');
    else if (currentTime < 14.0) setActiveChapter('joyo-shield');
    else if (currentTime < 19.0) setActiveChapter('joyo-epox');
    else if (currentTime < 23.5) setActiveChapter('plant-web');
    else setActiveChapter('contact');
  };

  const safePlay = (video: HTMLVideoElement) => {
    try {
      const playPromise = video.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {});
      }
    } catch {
      // Ignore browsers/test environments that block or omit HTMLMediaElement.play
    }
  };

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      safePlay(video);
    } else {
      video.pause();
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
  };

  const jumpToChapter = (chapter: VideoChapter) => {
    const video = videoRef.current;
    setActiveChapter(chapter.id);
    if (!video) return;
    video.currentTime = chapter.time;
    safePlay(video);
  };

  return (
    <section
      className={cn(
        'border-t border-[#DCEAE2] bg-[#FAFDFB]',
        compact ? 'py-12 md:py-16' : 'section-padding',
      )}
      aria-label="Instagram Brand Showcase Video"
    >
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
          {/* Left Column: Editorial Story, Chapter Selector & Download CTA */}
          <Reveal className="lg:col-span-6">
            <SectionHeader
              eyebrow="Brand Film · 4:5 Format"
              title="Joyous Industries Showcase Video"
              description="Explore our complete product lineup, manufacturing capabilities, and ISO 9001:2015 quality culture in a 28-second social showcase."
            />

            <div className="mt-6 rounded-2xl border border-[#DCEAE2] bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-[0.15em] text-[#14532D]">
                <span className="inline-flex items-center gap-1.5">
                  <Film className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                  <span>Jump to Scene</span>
                </span>
                <span className="text-[#5B7466]">1080 × 1350 · 30 FPS · Stereo</span>
              </div>

              <div className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {VIDEO_CHAPTERS.map((chapter) => {
                  const isActive = activeChapter === chapter.id;
                  return (
                    <button
                      key={chapter.id}
                      type="button"
                      onClick={() => jumpToChapter(chapter)}
                      aria-pressed={isActive}
                      className={cn(
                        'rounded-xl border px-3 py-2.5 text-left transition-all',
                        isActive
                          ? 'border-[#0E4A28] bg-[#0E4A28] text-white shadow-sm'
                          : 'border-[#DCEAE2] bg-[#FAFDFB] text-[#0E2419] hover:border-[#15803D] hover:bg-[#ECFDF5]',
                      )}
                    >
                      <div className="text-xs font-bold leading-tight">{chapter.label}</div>
                      <div
                        className={cn(
                          'mt-0.5 text-[10.5px] font-medium',
                          isActive ? 'text-[#86EFAC]' : 'text-[#5B7466]',
                        )}
                      >
                        {chapter.range}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <ul className="mt-5 grid grid-cols-1 gap-2.5 text-xs font-medium text-[#3E5247] sm:grid-cols-2 sm:text-sm">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803D]" aria-hidden="true" />
                <span>JOYO FIX, JOYO SHIELD &amp; JOYO EPOX</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803D]" aria-hidden="true" />
                <span>Ready for Instagram 4:5 Feed Post</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803D]" aria-hidden="true" />
                <span>Ahmedabad Plant &amp; QC Lab Highlights</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803D]" aria-hidden="true" />
                <span>Original Soundtrack &amp; Motion Mix</span>
              </li>
            </ul>

            <div className="mt-7 flex flex-wrap items-center gap-3.5">
              <a
                href={INSTAGRAM_VIDEO_PATH}
                download="joyous-industries-instagram-post.mp4"
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#0E4A28] px-6 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#15803D]"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Download Instagram Video (MP4)</span>
              </a>

              {companyConfig.social.instagramUrl && (
                <a
                  href={companyConfig.social.instagramUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-[#C7DFD0] bg-white px-5 text-sm font-semibold text-[#14532D] transition-colors hover:border-[#14532D] hover:bg-[#ECFDF5]"
                >
                  <span>Visit @joyousindustries</span>
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              )}
            </div>
          </Reveal>

          {/* Right Column: Instagram 4:5 Post Frame Player */}
          <Reveal delay={0.08} className="flex justify-center lg:col-span-6">
            <div className="w-full max-w-[440px] overflow-hidden rounded-3xl border border-[#DCEAE2] bg-white shadow-[0_24px_54px_-18px_rgba(14,74,40,0.28)]">
              {/* Social Post Header Chrome */}
              <div className="flex items-center justify-between border-b border-[#E6F0EA] bg-white px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border border-[#DCEAE2] bg-[#FAFDFB] p-1">
                    <img
                      src={siteImages.brandLogo}
                      alt={companyConfig.company.name}
                      width={1024}
                      height={873}
                      className="h-full w-full object-contain"
                    />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-[#0E2419]">joyousindustries</div>
                    <div className="text-[10.5px] font-medium text-[#5B7466]">
                      Ahmedabad, Gujarat · Nextgen Chemistry
                    </div>
                  </div>
                </div>
                <span className="rounded-full bg-[#ECFDF5] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#14532D]">
                  4:5 Post
                </span>
              </div>

              {/* 4:5 Portrait Video Viewport */}
              <div className="relative aspect-[4/5] w-full bg-[#072915]">
                <video
                  ref={videoRef}
                  src={INSTAGRAM_VIDEO_PATH}
                  poster={INSTAGRAM_POSTER_PATH}
                  controls
                  playsInline
                  preload="none"
                  aria-label="Joyous Industries 4:5 Instagram Showcase Video"
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => setIsPlaying(false)}
                  onTimeUpdate={(e) => syncChapterFromTime(e.currentTarget.currentTime)}
                  className="h-full w-full object-cover"
                />

                {!isPlaying && (
                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label="Play showcase video"
                    className="group absolute inset-0 flex items-center justify-center bg-[#051D0F]/20 transition-colors hover:bg-[#051D0F]/10"
                  >
                    <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white/95 text-[#0E4A28] shadow-xl transition-transform duration-200 group-hover:scale-110">
                      <Play className="ml-1 h-7 w-7 fill-current" aria-hidden="true" />
                    </span>
                  </button>
                )}
              </div>

              {/* Quick Playback Strip */}
              <div className="flex items-center justify-between border-t border-[#E6F0EA] bg-[#FAFDFB] px-4 py-2.5 text-xs">
                <button
                  type="button"
                  onClick={togglePlay}
                  className="inline-flex items-center gap-1.5 font-semibold text-[#14532D] hover:text-[#15803D]"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Pause Reel</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                      <span>Play Reel</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={isMuted ? 'Unmute video audio' : 'Mute video audio'}
                  className="inline-flex items-center gap-1.5 font-medium text-[#4A5E53] hover:text-[#14532D]"
                >
                  {isMuted ? (
                    <>
                      <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Muted</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                      <span>Audio On</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
