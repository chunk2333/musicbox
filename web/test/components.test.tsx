import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CoverImage, ArtistAvatar } from '../src/components/common/CoverImage';
import { EmptyState } from '../src/components/common/EmptyState';
import { Modal } from '../src/components/common/Modal';
import { TrackList } from '../src/components/library/TrackList';
import { usePlayerStore } from '../src/state/player';
import { useLocalStore } from '../src/state/local';
import type { TrackDto } from '../src/types';

function mkTrack(id: number, overrides: Partial<TrackDto> = {}): TrackDto {
  return {
    id,
    title: `曲目${id}`,
    titleFromTags: true,
    artistId: 1,
    artistName: '周杰伦',
    albumId: 1,
    albumTitle: '范特西',
    albumYear: 2001,
    trackNo: id,
    discNo: 1,
    credits: null,
    durationMs: 240_000,
    format: 'mp3',
    sampleRate: 44100,
    bitsPerSample: 16,
    bitrate: 320_000,
    sizeBytes: 5_000_000,
    hasCover: false,
    hasLyrics: false,
    lyricSource: null,
    playStatus: 'ok',
    libraryPath: `x/${id}.mp3`,
    originalFilename: `${id}.mp3`,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function renderWithRouter(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

describe('CoverImage', () => {
  it('有 src 时渲染 img', () => {
    render(<CoverImage src="/api/public/cover/track/1" alt="封面" />);
    const img = screen.getByRole('img') as HTMLImageElement;
    expect(img.tagName).toBe('IMG');
    expect(img.src).toContain('/api/public/cover/track/1');
  });

  it('无 src 时渲染占位符', () => {
    render(<CoverImage src={null} alt="封面" />);
    expect(screen.getByRole('img')).not.toBeInstanceOf(HTMLImageElement);
  });

  it('加载失败回退占位符', () => {
    render(<CoverImage src="/broken.png" alt="封面" />);
    const img = screen.getByRole('img') as HTMLImageElement;
    fireEvent.error(img);
    expect(screen.getByRole('img')).not.toBeInstanceOf(HTMLImageElement);
  });
});

describe('ArtistAvatar', () => {
  it('无封面时显示首字母', () => {
    render(<ArtistAvatar name="周杰伦" src={null} />);
    expect(screen.getByText('周')).toBeInTheDocument();
  });
});

describe('EmptyState', () => {
  it('渲染标题/描述/操作', () => {
    render(
      <EmptyState
        title="曲库为空"
        description="请先上传音乐"
        action={<button>去上传</button>}
      />,
    );
    expect(screen.getByText('曲库为空')).toBeInTheDocument();
    expect(screen.getByText('请先上传音乐')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '去上传' })).toBeInTheDocument();
  });
});

describe('Modal', () => {
  it('打开/关闭（按钮、Esc、遮罩）', () => {
    const onClose = vi.fn();
    const { unmount } = render(
      <Modal open onClose={onClose} title="测试">
        <p>内容</p>
      </Modal>,
    );
    expect(screen.getByText('内容')).toBeInTheDocument();

    // Esc
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();

    // 遮罩点击关闭
    const { container: c2 } = render(
      <Modal open onClose={onClose} title="测试">
        <p>内容</p>
      </Modal>,
    );
    const backdrop = c2.querySelector('.modal-backdrop')!;
    fireEvent.mouseDown(backdrop);
    expect(onClose).toHaveBeenCalledTimes(2);

    // 内容区点击不关闭
    fireEvent.mouseDown(c2.querySelector('.modal-body p')!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('open=false 不渲染', () => {
    render(
      <Modal open={false} onClose={() => undefined} title="测试">
        <p>隐藏内容</p>
      </Modal>,
    );
    expect(screen.queryByText('隐藏内容')).not.toBeInTheDocument();
  });
});

describe('TrackList', () => {
  beforeEach(() => {
    usePlayerStore.setState({ queue: [], currentIndex: -1, playing: false, shuffle: false, repeat: 'off' });
    useLocalStore.setState({ playlists: [], recents: [] });
  });

  it('渲染曲目行与时长', () => {
    renderWithRouter(<TrackList tracks={[mkTrack(1), mkTrack(2)]} />);
    expect(screen.getByText('曲目1')).toBeInTheDocument();
    expect(screen.getByText('曲目2')).toBeInTheDocument();
    expect(screen.getAllByText('4:00')).toHaveLength(2);
    expect(screen.getAllByText('周杰伦').length).toBeGreaterThanOrEqual(2);
  });

  it('点击行播放整个列表', () => {
    renderWithRouter(<TrackList tracks={[mkTrack(1), mkTrack(2), mkTrack(3)]} />);
    fireEvent.click(screen.getByText('曲目2'));
    const s = usePlayerStore.getState();
    expect(s.queue).toHaveLength(3);
    expect(s.currentIndex).toBe(1);
    expect(s.playing).toBe(true);
  });

  it('文件缺失的曲目禁用且不可播放', () => {
    renderWithRouter(<TrackList tracks={[mkTrack(1, { playStatus: 'missing_file' })]} />);
    const row = screen.getByText('曲目1').closest('.track-row')!;
    expect(row.className).toContain('disabled');
    fireEvent.click(screen.getByText('曲目1'));
    expect(usePlayerStore.getState().queue).toHaveLength(0);
  });

  it('空列表显示提示', () => {
    renderWithRouter(<TrackList tracks={[]} emptyHint="这里什么都没有" />);
    expect(screen.getByText('这里什么都没有')).toBeInTheDocument();
  });

  it('表头可排序（点击触发 onSortChange）', () => {
    const onSort = vi.fn();
    renderWithRouter(<TrackList tracks={[mkTrack(1)]} onSortChange={onSort} />);
    fireEvent.click(screen.getByText(/标题/));
    expect(onSort).toHaveBeenCalledWith('title');
    fireEvent.click(screen.getByText(/时长/));
    expect(onSort).toHaveBeenCalledWith('duration');
  });

  it('"添加到歌单"打开模态框并可创建歌单', async () => {
    renderWithRouter(<TrackList tracks={[mkTrack(7)]} />);
    fireEvent.click(screen.getByLabelText('将 曲目7 添加到歌单'));
    await waitFor(() => {
      expect(screen.getByText('添加到歌单')).toBeInTheDocument();
    });
    const input = screen.getByPlaceholderText('新建歌单名称…');
    fireEvent.change(input, { target: { value: '我的收藏' } });
    fireEvent.click(screen.getByRole('button', { name: /创建并添加/ }));
    await waitFor(() => {
      const pls = useLocalStore.getState().playlists;
      expect(pls).toHaveLength(1);
      expect(pls[0]!.name).toBe('我的收藏');
      expect(pls[0]!.tracks.map((t) => t.id)).toEqual([7]);
    });
  });

  it('"下一首播放"插入队列', () => {
    usePlayerStore.getState().playQueue([mkTrack(1)], 0);
    renderWithRouter(<TrackList tracks={[mkTrack(2)]} />);
    fireEvent.click(screen.getByLabelText('将 曲目2 插入下一首播放'));
    const s = usePlayerStore.getState();
    expect(s.queue.map((t) => t.id)).toEqual([1, 2]);
    expect(s.currentIndex).toBe(0);
  });
});