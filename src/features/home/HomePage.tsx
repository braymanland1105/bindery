import { Link } from 'react-router-dom';
import { Icon } from '../../components/ui';

const tools = [
  {
    to: '/merge',
    tone: 'merge',
    icon: 'merge_type',
    title: 'Merge',
    copy: 'PDF · Word · images',
    action: 'Merge',
    art: 'merge'
  },
  {
    to: '/word',
    tone: 'word',
    icon: 'description',
    title: 'Word',
    copy: 'DOCX · in order',
    action: 'Word',
    art: 'word'
  },
  {
    to: '/optimize',
    tone: 'optimize',
    icon: 'bolt',
    title: 'Optimize',
    copy: 'Smaller · searchable',
    action: 'Optimize',
    art: 'optimize'
  },
  {
    to: '/booklet',
    tone: 'impose',
    icon: 'menu_book',
    title: 'Booklet',
    copy: 'Saddle-stitch · fold',
    action: 'Booklet',
    art: 'impose'
  },
  {
    to: '/poster',
    tone: 'poster',
    icon: 'wallpaper',
    title: 'Poster',
    copy: 'Any size · true scale',
    action: 'Poster',
    art: 'poster'
  }
];

function ToolArt({ type }: { type: string }) {
  if (type === 'merge') {
    return (
      <div className="home-art home-art--merge" aria-hidden="true">
        <div className="art-page art-page--a">
          <span className="art-tag" aria-hidden="true" />
          <i />
          <i />
          <i />
        </div>
        <div className="art-page art-page--b">
          <span className="art-tag art-tag--docx" aria-hidden="true" />
          <i />
          <i />
          <i />
        </div>
        <div className="art-page art-page--c">
          <span className="art-tag art-tag--img" aria-hidden="true" />
          <span className="art-image" />
          <i />
        </div>
        <span className="art-bubble"><Icon name="add" /></span>
      </div>
    );
  }
  if (type === 'word') {
    return (
      <div className="home-art home-art--word" aria-hidden="true">
        <div className="art-page art-page--a">
          <span className="art-tag art-tag--word" aria-hidden="true" />
          <i />
          <i />
          <i />
        </div>
        <div className="art-page art-page--b">
          <span className="art-tag art-tag--word" aria-hidden="true" />
          <i />
          <i />
        </div>
        <span className="art-bubble"><Icon name="description" /></span>
      </div>
    );
  }
  if (type === 'optimize') {
    return (
      <div className="home-art home-art--optimize" aria-hidden="true">
        <div className="art-ring">
          <span>72%</span>
        </div>
        <div className="art-bars">
          <span style={{ width: '86%' }} />
          <span style={{ width: '64%' }} />
          <span style={{ width: '42%' }} />
        </div>
        <span className="art-badge"><Icon name="text_fields" /></span>
      </div>
    );
  }
  if (type === 'poster') {
    return (
      <div className="home-art home-art--poster" aria-hidden="true">
        <div className="art-poster">
          <div className="art-poster__tiles">
            <i /><i /><i /><i /><i /><i />
          </div>
          <span className="art-poster__ruler" />
        </div>
        <span className="art-badge art-badge--poster"><Icon name="wallpaper" /></span>
      </div>
    );
  }
  return (
    <div className="home-art home-art--impose" aria-hidden="true">
      <div className="art-sheet art-sheet--back">
        <span className="art-half" />
        <span className="art-half" />
      </div>
      <div className="art-sheet art-sheet--front">
        <span className="art-half"><i /><i /><i /></span>
        <span className="art-cut" />
        <span className="art-half"><i /><i /><i /></span>
      </div>
      <span className="art-scissors"><Icon name="menu_book" /></span>
    </div>
  );
}

export default function HomePage() {
  return (
    <div className="page home-page">
      <section className="home-hero">
        <div className="home-hero__copy">
          <h1 className="home-title">
            Documents,
            <br />
            <span className="accent">finished.</span>
          </h1>
          <p className="home-sub">Merge, optimize, and print — on-device.</p>
          <div className="home-hero__actions">
            <Link className="btn btn--filled btn--xl" to="/merge">
              <Icon name="add" />
              Start
              <Icon name="arrow_forward" />
            </Link>
          </div>
        </div>
        <div className="home-hero__art" aria-hidden="true">
          <div className="hero-stack">
            <div className="hero-sheet hero-sheet--3">
              <div className="hero-sheet__grid"><i /><i /><i /><i /></div>
            </div>
            <div className="hero-sheet hero-sheet--2">
              <div className="hero-meter"><i /></div>
              <div className="hero-meter"><i /></div>
            </div>
            <div className="hero-sheet hero-sheet--1">
              <div className="hero-page-lines"><i /><i /><i /><i /></div>
              <span className="hero-seal"><Icon name="check" filled /></span>
            </div>
          </div>
          <span className="hero-orbit hero-orbit--a"><Icon name="text_fields" /></span>
          <span className="hero-orbit hero-orbit--b"><Icon name="lock" /></span>
          <span className="hero-orbit hero-orbit--c"><Icon name="auto_awesome" filled /></span>
        </div>
      </section>

      <section className="home-tools" aria-label="Bindery tools">
        {tools.map((tool) => (
          <Link key={tool.to} className={`tool-card tool-card--${tool.tone}`} to={tool.to} aria-label={`${tool.action}: ${tool.copy}`}>
            <div className="tool-card__top">
              <span className={`icon-badge icon-badge--${tool.tone}`}>
                <Icon name={tool.icon} />
              </span>
              <span className="tool-card__arrow"><Icon name="north_east" /></span>
            </div>
            <h2>{tool.title}</h2>
            <p>{tool.copy}</p>
            <div className="tool-card__bottom">
              <ToolArt type={tool.art} />
            </div>
          </Link>
        ))}
      </section>
    </div>
  );
}
